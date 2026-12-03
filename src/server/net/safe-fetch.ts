import { lookup as dnsLookup } from 'node:dns/promises';
import type { LookupAddress } from 'node:dns';
import ipaddr from 'ipaddr.js';
import { Agent, request } from 'undici';

/**
 * De enige manier waarop de portal iets van internet ophaalt (URL-test nu, route A en logo's later).
 * Zie PLAN.md §6. Kern: de DNS-resolutie gebeurt in de connect-stap zelf en elk adres wordt daar
 * getoetst, zodat er tussen toetsen en verbinden geen ander adres (DNS-rebinding) kan komen.
 */

export const SAFE_FETCH_LIMITS = { maxBytes: 1_000_000, timeoutMs: 10_000, maxRedirects: 3 } as const;
export const USER_AGENT = 'DSSP-catalogus/1.0 (+https://dssp.coe-dsc.nl/ontwikkelaars)';

export type SafeFetchErrorCode =
  | 'invalid-url'
  | 'scheme'
  | 'port'
  | 'credentials'
  | 'blocked-address'
  | 'dns'
  | 'timeout'
  | 'too-large'
  | 'content-type'
  | 'http-status'
  | 'too-many-redirects'
  | 'network';

export type SafeFetchResult =
  | { ok: true; status: number; url: string; contentType: string; body: Uint8Array }
  | { ok: false; code: SafeFetchErrorCode; message: string; status?: number };

export type LookupAll = (hostname: string) => Promise<LookupAddress[]>;

export interface SafeFetchOptions {
  accept: 'json' | 'image';
  /** Alleen voor tests: vervangt de DNS-resolutie. */
  lookupAll?: LookupAll;
  maxBytes?: number;
  timeoutMs?: number;
}

class SafeFetchError extends Error {
  constructor(public code: SafeFetchErrorCode, message: string, public status?: number) {
    super(message);
  }
}

/** Alleen gewone publieke unicast-adressen. Privé, loopback, link-local, CGNAT, gereserveerd, ULA, mapped, NAT64, 6to4, Teredo enz. vallen af. */
export function isPublicAddress(address: string): boolean {
  if (!ipaddr.isValid(address)) return false;
  let ip = ipaddr.parse(address);
  if (ip.kind() === 'ipv6' && (ip as ipaddr.IPv6).isIPv4MappedAddress()) ip = (ip as ipaddr.IPv6).toIPv4Address();
  return ip.range() === 'unicast';
}

/** Controles op de URL zelf (vóór DNS). */
export function checkUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new SafeFetchError('invalid-url', 'Dit is geen geldige URL.');
  }
  if (url.protocol !== 'https:') throw new SafeFetchError('scheme', 'Alleen https-adressen zijn toegestaan.');
  if (url.port && url.port !== '443') throw new SafeFetchError('port', 'Alleen de standaardpoort 443 is toegestaan.');
  if (url.username || url.password) throw new SafeFetchError('credentials', 'Een gebruikersnaam of wachtwoord in de URL is niet toegestaan.');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (ipaddr.isValid(host) && !isPublicAddress(host)) throw new SafeFetchError('blocked-address', 'Dit adres is niet publiek bereikbaar.');
  if (host === 'localhost' || host.endsWith('.localhost') || !host.includes('.')) {
    throw new SafeFetchError('blocked-address', 'Dit adres is niet publiek bereikbaar.');
  }
  return url;
}

const defaultLookupAll: LookupAll = (hostname) => dnsLookup(hostname, { all: true, verbatim: true });

/** Resolve + toets in één stap; gebruikt door de connect-stap van undici. */
export async function resolvePublic(hostname: string, lookupAll: LookupAll = defaultLookupAll): Promise<LookupAddress> {
  const host = hostname.replace(/^\[|\]$/g, '');
  let addresses: LookupAddress[];
  if (ipaddr.isValid(host)) addresses = [{ address: host, family: ipaddr.parse(host).kind() === 'ipv6' ? 6 : 4 }];
  else {
    try {
      addresses = await lookupAll(host);
    } catch {
      throw new SafeFetchError('dns', `De naam ${host} bestaat niet of is niet te vinden.`);
    }
  }
  if (addresses.length === 0) throw new SafeFetchError('dns', `De naam ${host} heeft geen adres.`);
  // Eén niet-publiek adres is genoeg om te weigeren.
  if (addresses.some((a) => !isPublicAddress(a.address))) {
    throw new SafeFetchError('blocked-address', `${host} verwijst naar een adres dat niet publiek bereikbaar is.`);
  }
  return addresses[0]!;
}

function makeAgent(lookupAll: LookupAll, timeoutMs: number): Agent {
  return new Agent({
    connect: {
      timeout: timeoutMs,
      // Dezelfde signatuur als dns.lookup; Node vraagt soms om alle adressen (autoSelectFamily).
      lookup: ((hostname: string, options: { all?: boolean }, cb: (...args: unknown[]) => void) => {
        resolvePublic(hostname, lookupAll).then(
          (a) => (options?.all ? cb(null, [a]) : cb(null, a.address, a.family)),
          (err) => cb(err),
        );
      }) as never,
    },
    headersTimeout: timeoutMs,
    bodyTimeout: timeoutMs,
    maxResponseSize: -1,
  });
}

function contentTypeOk(ct: string, accept: SafeFetchOptions['accept']): boolean {
  const type = ct.split(';')[0]!.trim().toLowerCase();
  return accept === 'json' ? type === 'application/json' : ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'].includes(type);
}

export async function safeFetch(rawUrl: string, opts: SafeFetchOptions): Promise<SafeFetchResult> {
  const maxBytes = opts.maxBytes ?? SAFE_FETCH_LIMITS.maxBytes;
  const timeoutMs = opts.timeoutMs ?? SAFE_FETCH_LIMITS.timeoutMs;
  const agent = makeAgent(opts.lookupAll ?? defaultLookupAll, timeoutMs);
  const signal = AbortSignal.timeout(timeoutMs);
  try {
    let url = checkUrl(rawUrl);
    for (let hop = 0; ; hop++) {
      const res = await request(url, {
        method: 'GET',
        dispatcher: agent,
        signal,
        headers: {
          'user-agent': USER_AGENT,
          accept: opts.accept === 'json' ? 'application/json' : 'image/*',
        },
      });
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        await res.body.dump();
        if (hop >= SAFE_FETCH_LIMITS.maxRedirects) throw new SafeFetchError('too-many-redirects', `Meer dan ${SAFE_FETCH_LIMITS.maxRedirects} doorverwijzingen.`);
        // Elke doorverwijzing opnieuw door dezelfde controles.
        url = checkUrl(new URL(String(res.headers.location), url).toString());
        continue;
      }
      if (res.statusCode !== 200) {
        await res.body.dump();
        throw new SafeFetchError('http-status', `De server antwoordde met HTTP ${res.statusCode}.`, res.statusCode);
      }
      const ct = String(res.headers['content-type'] ?? '');
      if (!contentTypeOk(ct, opts.accept)) {
        await res.body.dump();
        throw new SafeFetchError('content-type', `Verkeerd Content-Type "${ct || 'leeg'}"; verwacht ${opts.accept === 'json' ? 'application/json' : 'een afbeelding'}.`, res.statusCode);
      }
      const declared = Number(res.headers['content-length'] ?? NaN);
      if (Number.isFinite(declared) && declared > maxBytes) {
        res.body.destroy();
        throw new SafeFetchError('too-large', `Het bestand is groter dan ${Math.round(maxBytes / 1000)} kB.`, res.statusCode);
      }
      const chunks: Uint8Array[] = [];
      let size = 0;
      for await (const chunk of res.body) {
        size += chunk.length;
        if (size > maxBytes) {
          res.body.destroy();
          throw new SafeFetchError('too-large', `Het bestand is groter dan ${Math.round(maxBytes / 1000)} kB.`, res.statusCode);
        }
        chunks.push(chunk);
      }
      return { ok: true, status: res.statusCode, url: url.toString(), contentType: ct, body: Buffer.concat(chunks) };
    }
  } catch (err) {
    if (err instanceof SafeFetchError) return { ok: false, code: err.code, message: err.message, ...(err.status ? { status: err.status } : {}) };
    // Fouten uit de connect-stap (lookup) komen soms ingepakt terug.
    const cause = (err as { cause?: unknown }).cause;
    if (cause instanceof SafeFetchError) return { ok: false, code: cause.code, message: cause.message };
    if (signal.aborted || (err as Error).name === 'TimeoutError' || /timeout/i.test((err as Error).message)) {
      return { ok: false, code: 'timeout', message: `Geen antwoord binnen ${timeoutMs / 1000} seconden.` };
    }
    return { ok: false, code: 'network', message: `De verbinding mislukte (${(err as Error).message}).` };
  } finally {
    await agent.close().catch(() => {});
  }
}
