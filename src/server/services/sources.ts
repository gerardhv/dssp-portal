import { createHash } from 'node:crypto';
import { and, desc, eq, inArray, isNotNull, isNull, lte } from 'drizzle-orm';
import type { Dispatcher } from 'undici';
import type { Db } from '../db/client';
import { auditLog, fetchLog, offeringDrafts, providers, sources, users } from '../db/schema';
import { domainMatches, parseJsonLimited } from '../../domain/domains';
import { byName } from '../../domain/neutrality/sort';
import { checkUrl, safeFetch, SafeFetchError, type LookupAll } from '../net/safe-fetch';
import { normalizeLogo, LOGO_MIME } from '../logos';
import { sendMail } from '../mail';
import { hitRateLimit } from '../rate-limit';
import { publishOffering } from './offering';
import { domainDecisionMail, domainPendingMail, sourceErrorMail, sourceFailingAdminMail } from './source-mails';

const DAY = 24 * 60 * 60 * 1000;
export const FAILING_DAYS = 30;
export const MANUAL_REFRESH_INTERVAL_MS = 60 * 1000;

export type FetchTrigger = 'daily' | 'manual' | 'register';
export type FetchResult = 'ok' | 'unchanged' | 'invalid' | 'unreachable';

export interface SourceIssue {
  severity: 'error' | 'warning';
  code: string;
  path?: string;
  message: string;
}

export interface RefreshOutcome {
  result: FetchResult | 'skipped' | 'limited';
  message?: string;
  issues: SourceIssue[];
  /** De aanbieder is (nu) op route A en de catalogus toont deze versie. */
  active: boolean;
}

/** Alleen voor tests: verbinding en DNS vervangen. */
export interface FetchHooks {
  dispatcher?: Dispatcher;
  lookupAll?: LookupAll;
}

export class SourceError extends Error {}

const adminEmail = () => process.env.ADMIN_EMAIL ?? 'info@coe-dsc.nl';

async function audit(db: Db, actor: string, action: string, target: string, details?: unknown) {
  await db.insert(auditLog).values({ actor, action, target, details: details ?? null });
}

async function recipients(db: Db, providerId: string): Promise<string[]> {
  const rows = await db.select({ email: users.email }).from(users).where(and(eq(users.providerId, providerId), isNull(users.disabledAt)));
  return rows.map((r) => r.email);
}

export async function getSource(db: Db, providerId: string) {
  const [s] = await db.select().from(sources).where(eq(sources.providerId, providerId));
  return s ?? null;
}

export async function fetchHistory(db: Db, providerId: string, limit = 20) {
  return db.select().from(fetchLog).where(eq(fetchLog.providerId, providerId)).orderBy(desc(fetchLog.at), desc(fetchLog.id)).limit(limit);
}

/**
 * Registreert (of wijzigt) de bron-URL. De aanbieder verklaart hierbij eenmalig dat elke versie
 * van het bestand juist is (aanname 2). Op het eigen domein wordt direct opgehaald; op een ander
 * domein pas na goedkeuring door de beheerder.
 */
export async function registerSource(
  db: Db,
  providerId: string,
  rawUrl: string,
  opts: { actor: string; origin: string; now?: Date; hooks?: FetchHooks },
): Promise<RefreshOutcome & { domainStatus: string }> {
  const now = opts.now ?? new Date();
  const [p] = await db.select().from(providers).where(eq(providers.id, providerId));
  if (!p || p.status !== 'active') throw new SourceError('Deze deelname is beëindigd.');
  let url: string;
  try {
    url = checkUrl(rawUrl.trim()).toString();
  } catch (e) {
    if (e instanceof SafeFetchError) throw new SourceError(e.message);
    throw e;
  }
  const domainStatus = domainMatches(url, p.registeredDomain) ? 'match' : 'pending_approval';
  const previous = await getSource(db, providerId);
  // Dezelfde URL nog eens opgeven terwijl die al wacht: niet opnieuw de beheerder mailen.
  const alreadyPending = previous?.url === url && previous.domainStatus === 'pending_approval';
  const values = {
    url,
    domainStatus,
    domainDecidedBy: null,
    domainDecidedAt: null,
    declaredBy: opts.actor,
    declaredAt: now,
    etag: null,
    lastModified: null,
    // Nieuwe URL: de status van de vorige URL geldt niet meer (de historie blijft wel bewaard).
    lastAttemptAt: null,
    lastSuccessAt: null,
    lastResult: null,
    lastErrors: null,
    failingSince: null,
    notifiedErrorKey: null,
    adminNotifiedAt: null,
    logoUrl: null,
  };
  await db.insert(sources).values({ providerId, ...values, createdAt: now }).onConflictDoUpdate({ target: sources.providerId, set: values });
  await audit(db, opts.actor, 'source.register', providerId, { url, domainStatus });

  if (domainStatus === 'pending_approval') {
    if (!alreadyPending) await sendMail(domainPendingMail(adminEmail(), { providerName: p.name, url, registeredDomain: p.registeredDomain, adminUrl: `${opts.origin}/portaal/beheer/bronnen` }));
    return { domainStatus, result: 'skipped', message: 'pending', issues: [], active: p.route === 'file' };
  }
  return { domainStatus, ...(await refreshSource(db, providerId, 'register', { now, origin: opts.origin, hooks: opts.hooks })) };
}

const errorKey = (result: string, issues: SourceIssue[]) =>
  createHash('sha256')
    .update(JSON.stringify([result, issues.filter((i) => i.severity === 'error').map((i) => [i.code, i.path ?? '', i.message])]))
    .digest('hex');

/**
 * Haalt het bestand op en publiceert het als het geldig is. Bij een fout blijft de laatste
 * geldige versie staan en krijgt de aanbieder één e-mail per nieuwe fout.
 */
export async function refreshSource(
  db: Db,
  providerId: string,
  trigger: FetchTrigger,
  opts: { now?: Date; origin: string; hooks?: FetchHooks },
): Promise<RefreshOutcome> {
  const now = opts.now ?? new Date();
  const src = await getSource(db, providerId);
  const [p] = await db.select().from(providers).where(eq(providers.id, providerId));
  if (!src || !p) throw new SourceError('Er is geen bron geregistreerd.');
  const active = p.route === 'file';
  if (p.status !== 'active') return { result: 'skipped', message: 'Deze deelname is beëindigd.', issues: [], active };
  if (src.domainStatus === 'pending_approval') return { result: 'skipped', message: 'De URL wacht op goedkeuring van de beheerder.', issues: [], active };
  if (src.domainStatus === 'rejected') return { result: 'skipped', message: 'De beheerder heeft deze URL niet goedgekeurd.', issues: [], active };
  if (trigger === 'manual' && !(await hitRateLimit(db, `refresh:${providerId}`, 1, MANUAL_REFRESH_INTERVAL_MS, now))) {
    return { result: 'limited', message: 'Verversen kan één keer per minuut.', issues: [], active };
  }

  const started = Date.now();
  const res = await safeFetch(src.url, {
    accept: 'json',
    // Alleen voorwaardelijk ophalen als de huidige versie al uit deze bron komt.
    ifNoneMatch: active ? src.etag : null,
    ifModifiedSince: active ? src.lastModified : null,
    ...(opts.hooks?.dispatcher ? { dispatcher: opts.hooks.dispatcher } : {}),
    ...(opts.hooks?.lookupAll ? { lookupAll: opts.hooks.lookupAll } : {}),
  });

  let result: FetchResult;
  let issues: SourceIssue[] = [];
  /** Logo-URL die na deze poging als verwerkt geldt (bij een mislukt logo: de vorige, zodat het opnieuw wordt geprobeerd). */
  let processedLogoUrl = src.logoUrl;
  if (!res.ok) {
    result = 'unreachable';
    issues = [{ severity: 'error', code: res.code, message: res.message }];
  } else if (res.notModified) {
    result = 'unchanged';
    await db.update(providers).set({ lastConfirmedAt: now, unconfirmedSince: null }).where(eq(providers.id, providerId));
  } else {
    let parsed: unknown;
    try {
      parsed = parseJsonLimited(new TextDecoder('utf-8').decode(res.body));
    } catch (e) {
      parsed = undefined;
      issues = [{ severity: 'error', code: 'invalid-json', message: `Geen geldige JSON: ${(e as Error).message}` }];
    }
    if (parsed === undefined) result = 'invalid';
    else {
      const pub = await publishOffering(db, providerId, parsed, { source: 'file', publishedBy: `bron (${trigger})`, now });
      issues = pub.issues.filter((i) => i.severity !== 'info').map((i) => ({ severity: i.severity as 'error' | 'warning', code: i.code, path: i.path, message: i.message }));
      if (!pub.published) result = 'invalid';
      else {
        result = pub.unchanged ? 'unchanged' : 'ok';
        // Zonder logoUrl blijft een bestaand logo staan.
        const logoUrl = pub.document?.provider.logoUrl ?? null;
        if (logoUrl && (logoUrl !== src.logoUrl || !p.logoMime)) {
          const logoIssue = await updateLogo(db, providerId, logoUrl, now, opts.hooks);
          if (logoIssue) issues.push(logoIssue);
          else processedLogoUrl = logoUrl;
        }
      }
    }
  }

  const success = result === 'ok' || result === 'unchanged';
  if (success) {
    await db
      .update(sources)
      .set({
        lastAttemptAt: now,
        lastSuccessAt: now,
        lastResult: result,
        lastErrors: issues,
        failingSince: null,
        notifiedErrorKey: null,
        adminNotifiedAt: null,
        etag: res.ok ? res.etag : src.etag,
        lastModified: res.ok ? res.lastModified : src.lastModified,
        logoUrl: processedLogoUrl,
      })
      .where(eq(sources.providerId, providerId));
    await db.update(providers).set({ route: 'file', sourceUrl: src.url }).where(eq(providers.id, providerId));
    if (!active) {
      // Eerste geldige versie: de aanbieder gaat over op route A. Het oude concept vervalt.
      await db.delete(offeringDrafts).where(eq(offeringDrafts.providerId, providerId));
      await audit(db, 'systeem', 'source.activated', providerId, { url: src.url });
    }
  } else {
    const key = errorKey(result, issues);
    await db
      .update(sources)
      .set({ lastAttemptAt: now, lastResult: result, lastErrors: issues, failingSince: src.failingSince ?? now, notifiedErrorKey: key })
      .where(eq(sources.providerId, providerId));
    // Eén e-mail per nieuwe fout; bij een handmatige poging ziet de aanbieder de fout al op het scherm.
    if (key !== src.notifiedErrorKey && trigger === 'daily') {
      for (const to of await recipients(db, providerId)) {
        await sendMail(sourceErrorMail(to, { providerName: p.name, url: src.url, result, errors: issues.filter((i) => i.severity === 'error'), portalUrl: `${opts.origin}/portaal/bron` }));
      }
    }
  }

  await db.insert(fetchLog).values({
    providerId,
    at: now,
    trigger,
    url: src.url,
    httpStatus: res.ok ? res.status : (res.status ?? null),
    durationMs: Date.now() - started,
    bytes: res.ok ? res.body.length : null,
    result,
    errors: issues.length ? issues : null,
  });
  return { result, issues, active: success || active };
}

/** Haalt het logo op via safeFetch en zet het om naar het vaste formaat. Een fout is een waarschuwing. */
async function updateLogo(db: Db, providerId: string, logoUrl: string, now: Date, hooks?: FetchHooks): Promise<SourceIssue | null> {
  const res = await safeFetch(logoUrl, { accept: 'image', ...(hooks?.dispatcher ? { dispatcher: hooks.dispatcher } : {}), ...(hooks?.lookupAll ? { lookupAll: hooks.lookupAll } : {}) });
  if (!res.ok) return { severity: 'warning', code: 'logo', path: '/provider/logoUrl', message: `Logo niet opgehaald: ${res.message} Het vorige logo blijft staan.` };
  try {
    const logo = await normalizeLogo(res.body);
    await db.update(providers).set({ logo, logoMime: LOGO_MIME, logoUpdatedAt: now }).where(eq(providers.id, providerId));
    return null;
  } catch {
    return { severity: 'warning', code: 'logo', path: '/provider/logoUrl', message: 'Het logo kon niet als afbeelding worden gelezen. Het vorige logo blijft staan.' };
  }
}

/** Terug naar route B: de laatst gepubliceerde versie wordt het nieuwe concept. */
export async function withdrawSource(db: Db, providerId: string, actor: string): Promise<void> {
  await db.delete(sources).where(eq(sources.providerId, providerId));
  await db.delete(offeringDrafts).where(eq(offeringDrafts.providerId, providerId));
  await db.update(providers).set({ route: 'portal', sourceUrl: null }).where(eq(providers.id, providerId));
  await audit(db, actor, 'source.withdraw', providerId);
}

// --- Beheer --------------------------------------------------------------------

export async function listPendingDomains(db: Db) {
  return db
    .select({ providerId: sources.providerId, url: sources.url, declaredBy: sources.declaredBy, declaredAt: sources.declaredAt, name: providers.name, slug: providers.slug, registeredDomain: providers.registeredDomain })
    .from(sources)
    .innerJoin(providers, eq(providers.id, sources.providerId))
    .where(and(eq(sources.domainStatus, 'pending_approval'), eq(providers.status, 'active')))
    .orderBy(sources.declaredAt);
}

export async function listAllSources(db: Db) {
  const rows = await db
    .select({ providerId: sources.providerId, url: sources.url, domainStatus: sources.domainStatus, lastAttemptAt: sources.lastAttemptAt, lastSuccessAt: sources.lastSuccessAt, lastResult: sources.lastResult, name: providers.name, slug: providers.slug })
    .from(sources)
    .innerJoin(providers, eq(providers.id, sources.providerId))
    .where(eq(providers.status, 'active'));
  return rows.sort(byName);
}

export async function listFailingSources(db: Db, now = new Date(), days = FAILING_DAYS) {
  return db
    .select({ providerId: sources.providerId, url: sources.url, failingSince: sources.failingSince, lastResult: sources.lastResult, lastErrors: sources.lastErrors, name: providers.name, slug: providers.slug })
    .from(sources)
    .innerJoin(providers, eq(providers.id, sources.providerId))
    .where(and(eq(providers.status, 'active'), isNotNull(sources.failingSince), lte(sources.failingSince, new Date(now.getTime() - days * DAY))))
    .orderBy(sources.failingSince);
}

export async function decideDomain(
  db: Db,
  providerId: string,
  approve: boolean,
  opts: { actor: string; origin: string; now?: Date; hooks?: FetchHooks },
): Promise<RefreshOutcome | null> {
  const now = opts.now ?? new Date();
  const src = await getSource(db, providerId);
  if (!src || src.domainStatus !== 'pending_approval') throw new SourceError('Deze URL wacht niet (meer) op goedkeuring.');
  const [p] = await db.select().from(providers).where(eq(providers.id, providerId));
  await db.update(sources).set({ domainStatus: approve ? 'approved' : 'rejected', domainDecidedBy: opts.actor, domainDecidedAt: now }).where(eq(sources.providerId, providerId));
  await audit(db, opts.actor, approve ? 'source.domain.approve' : 'source.domain.reject', providerId, { url: src.url });
  const outcome = approve ? await refreshSource(db, providerId, 'register', { now, origin: opts.origin, hooks: opts.hooks }) : null;
  for (const to of await recipients(db, providerId)) {
    await sendMail(domainDecisionMail(to, { providerName: p!.name, url: src.url, approved: approve, portalUrl: `${opts.origin}/portaal/bron` }));
  }
  return outcome;
}

// --- Dagelijkse ronde ----------------------------------------------------------

/**
 * Haalt alle bronnen op die mogen worden opgehaald, zet na 30 dagen zonder succes de markering
 * "niet recent bevestigd" (alleen voor wie al op route A zit) en waarschuwt de beheerder één keer.
 */
export async function runSourceChecks(db: Db, opts: { origin: string; now?: Date; hooks?: FetchHooks }) {
  const now = opts.now ?? new Date();
  const list = await db
    .select({ providerId: sources.providerId })
    .from(sources)
    .innerJoin(providers, eq(providers.id, sources.providerId))
    .where(and(eq(providers.status, 'active'), inArray(sources.domainStatus, ['match', 'approved'])));
  const results: Record<string, RefreshOutcome['result']> = {};
  for (const s of list) {
    try {
      results[s.providerId] = (await refreshSource(db, s.providerId, 'daily', { now, origin: opts.origin, hooks: opts.hooks })).result;
    } catch (e) {
      console.error('[bron] fout bij', s.providerId, e);
    }
  }

  const failing = await listFailingSources(db, now);
  const newlyFailing = [];
  for (const f of failing) {
    const [p] = await db.select({ route: providers.route, unconfirmedSince: providers.unconfirmedSince }).from(providers).where(eq(providers.id, f.providerId));
    if (p?.route === 'file' && !p.unconfirmedSince) {
      await db.update(providers).set({ unconfirmedSince: now }).where(eq(providers.id, f.providerId));
      await audit(db, 'systeem', 'provider.unconfirmed', f.providerId, { reason: 'source-failing', since: f.failingSince });
    }
    const [src] = await db.select({ adminNotifiedAt: sources.adminNotifiedAt }).from(sources).where(eq(sources.providerId, f.providerId));
    if (!src?.adminNotifiedAt) newlyFailing.push(f);
  }
  if (newlyFailing.length) {
    await sendMail(sourceFailingAdminMail(adminEmail(), { providers: newlyFailing.map((f) => ({ name: f.name, url: f.url, since: f.failingSince! })), adminUrl: `${opts.origin}/portaal/beheer/bronnen` }));
    await db.update(sources).set({ adminNotifiedAt: now }).where(inArray(sources.providerId, newlyFailing.map((f) => f.providerId)));
  }
  return { results, failing: failing.length, adminNotified: newlyFailing.length };
}
