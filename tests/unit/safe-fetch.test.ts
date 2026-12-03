import { MockAgent } from 'undici';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkUrl, isPublicAddress, resolvePublic, safeFetch, SAFE_FETCH_LIMITS, USER_AGENT, type LookupAll, type SafeFetchOptions } from '../../src/server/net/safe-fetch';

const fake = (...addresses: string[]): LookupAll => async () => addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));

describe('isPublicAddress', () => {
  it.each(['8.8.8.8', '145.100.1.1', '2606:4700::1111', '2a00:1450:4001::1'])('%s is publiek', (a) => {
    expect(isPublicAddress(a)).toBe(true);
  });
  it.each([
    ['127.0.0.1', 'loopback'],
    ['10.1.2.3', 'privé'],
    ['172.16.0.1', 'privé'],
    ['192.168.1.1', 'privé'],
    ['169.254.169.254', 'link-local (cloud-metadata)'],
    ['100.64.0.1', 'CGNAT'],
    ['0.0.0.0', 'unspecified'],
    ['198.18.0.1', 'benchmark'],
    ['224.0.0.1', 'multicast'],
    ['255.255.255.255', 'broadcast'],
    ['::1', 'IPv6 loopback'],
    ['::', 'IPv6 unspecified'],
    ['fc00::1', 'ULA'],
    ['fe80::1', 'IPv6 link-local'],
    ['::ffff:10.0.0.1', 'IPv4-mapped privé'],
    ['::ffff:127.0.0.1', 'IPv4-mapped loopback'],
    ['64:ff9b::a00:1', 'NAT64'],
    ['2002:a00:1::', '6to4'],
    ['2001::1', 'Teredo'],
    ['niet-een-adres', 'ongeldig'],
  ])('%s (%s) is geblokkeerd', (a) => {
    expect(isPublicAddress(a)).toBe(false);
  });
  it('IPv4-mapped publiek adres is toegestaan', () => {
    expect(isPublicAddress('::ffff:8.8.8.8')).toBe(true);
  });
});

describe('checkUrl', () => {
  it('accepteert een gewone https-URL', () => {
    expect(checkUrl('https://www.example.com/.well-known/data-space-offering.json').hostname).toBe('www.example.com');
  });
  it.each([
    ['http://www.example.com/x.json', 'scheme'],
    ['file:///etc/passwd', 'scheme'],
    ['ftp://example.com/x', 'scheme'],
    ['https://www.example.com:8443/x.json', 'port'],
    ['https://user:pw@www.example.com/x.json', 'credentials'],
    ['https://127.0.0.1/x.json', 'blocked-address'],
    ['https://[::1]/x.json', 'blocked-address'],
    ['https://169.254.169.254/latest/meta-data', 'blocked-address'],
    ['https://localhost/x.json', 'blocked-address'],
    ['https://intranet/x.json', 'blocked-address'],
    ['geen url', 'invalid-url'],
  ])('%s → %s', (url, code) => {
    expect(() => checkUrl(url)).toThrow(expect.objectContaining({ code }));
  });
});

describe('resolvePublic (toetsing in de connect-stap)', () => {
  it('laat een publiek adres door', async () => {
    expect((await resolvePublic('www.example.com', fake('93.184.216.34'))).address).toBe('93.184.216.34');
  });
  it('weigert een naam die naar een privé-adres wijst', async () => {
    await expect(resolvePublic('intern.example.com', fake('10.0.0.5'))).rejects.toMatchObject({ code: 'blocked-address' });
  });
  it('weigert als één van meerdere adressen niet publiek is', async () => {
    await expect(resolvePublic('mix.example.com', fake('93.184.216.34', '127.0.0.1'))).rejects.toMatchObject({ code: 'blocked-address' });
  });
  it('weigert een IPv6-naam naar ULA', async () => {
    await expect(resolvePublic('v6.example.com', fake('fd12::1'))).rejects.toMatchObject({ code: 'blocked-address' });
  });
  it('meldt een onbekende naam', async () => {
    await expect(resolvePublic('bestaat-niet.example', async () => { throw new Error('ENOTFOUND'); })).rejects.toMatchObject({ code: 'dns' });
  });
});

describe('safeFetch', () => {
  it('verbindt niet met een naam die naar een privé-adres wijst (ook niet na rebinding)', async () => {
    let calls = 0;
    // Eerste antwoord publiek, daarna privé: de connect-stap gebruikt het eigen, getoetste antwoord.
    const rebinding: LookupAll = async () => [{ address: calls++ === 0 ? '10.0.0.5' : '93.184.216.34', family: 4 }];
    const r = await safeFetch('https://rebind.example.com/x.json', { accept: 'json', lookupAll: rebinding, timeoutMs: 3000 });
    expect(r).toMatchObject({ ok: false, code: 'blocked-address' });
  });
  it('weigert http zonder verbinding te maken', async () => {
    let looked = false;
    const r = await safeFetch('http://www.example.com/x.json', { accept: 'json', lookupAll: async () => { looked = true; return []; } });
    expect(r).toMatchObject({ ok: false, code: 'scheme' });
    expect(looked).toBe(false);
  });
});

describe('safeFetch met nagebootste server (MockAgent)', () => {
  const HOST = 'https://www.aanbieder-a.example';
  const json = { 'content-type': 'application/json' };
  let agent: MockAgent;
  let pool: ReturnType<MockAgent['get']>;
  beforeEach(() => {
    agent = new MockAgent();
    agent.disableNetConnect();
    pool = agent.get(HOST);
  });
  afterEach(async () => {
    await agent.close();
  });
  const get = (path: string, extra: Partial<SafeFetchOptions> = {}) => safeFetch(`${HOST}${path}`, { accept: 'json', dispatcher: agent, ...extra });

  it('haalt een geldig JSON-bestand op met etag en last-modified', async () => {
    pool.intercept({ path: '/a.json', method: 'GET' }).reply(200, '{"x":1}', { headers: { ...json, etag: '"v1"', 'last-modified': 'Mon, 01 Dec 2026 10:00:00 GMT' } });
    const r = await get('/a.json');
    expect(r).toMatchObject({ ok: true, status: 200, notModified: false, etag: '"v1"', lastModified: 'Mon, 01 Dec 2026 10:00:00 GMT' });
    if (r.ok) expect(new TextDecoder().decode(r.body)).toBe('{"x":1}');
  });
  it('stuurt de User-Agent en accepteert application/json met charset', async () => {
    pool.intercept({ path: '/a.json', method: 'GET', headers: { 'user-agent': USER_AGENT } }).reply(200, '{}', { headers: { 'content-type': 'application/json; charset=utf-8' } });
    expect((await get('/a.json')).ok).toBe(true);
  });
  it('geeft notModified bij 304 op een voorwaardelijk verzoek', async () => {
    pool.intercept({ path: '/a.json', method: 'GET', headers: { 'if-none-match': '"v1"' } }).reply(304, '');
    expect(await get('/a.json', { ifNoneMatch: '"v1"' })).toMatchObject({ ok: true, notModified: true, etag: '"v1"' });
  });
  it('volgt een doorverwijzing binnen https', async () => {
    pool.intercept({ path: '/oud.json', method: 'GET' }).reply(301, '', { headers: { location: '/nieuw.json' } });
    pool.intercept({ path: '/nieuw.json', method: 'GET' }).reply(200, '{}', { headers: json });
    expect(await get('/oud.json')).toMatchObject({ ok: true, url: `${HOST}/nieuw.json` });
  });
  it('weigert een doorverwijzing naar een privé-IP', async () => {
    pool.intercept({ path: '/a.json', method: 'GET' }).reply(302, '', { headers: { location: 'https://169.254.169.254/latest/meta-data' } });
    expect(await get('/a.json')).toMatchObject({ ok: false, code: 'blocked-address' });
  });
  it('weigert een doorverwijzing naar localhost en naar IPv6-loopback', async () => {
    pool.intercept({ path: '/a.json', method: 'GET' }).reply(302, '', { headers: { location: 'https://127.0.0.1/x' } });
    pool.intercept({ path: '/b.json', method: 'GET' }).reply(302, '', { headers: { location: 'https://[::1]/x' } });
    expect(await get('/a.json')).toMatchObject({ ok: false, code: 'blocked-address' });
    expect(await get('/b.json')).toMatchObject({ ok: false, code: 'blocked-address' });
  });
  it('weigert een doorverwijzing naar http', async () => {
    pool.intercept({ path: '/a.json', method: 'GET' }).reply(301, '', { headers: { location: 'http://www.aanbieder-a.example/a.json' } });
    expect(await get('/a.json')).toMatchObject({ ok: false, code: 'scheme' });
  });
  it('weigert een doorverwijzing naar een andere poort', async () => {
    pool.intercept({ path: '/a.json', method: 'GET' }).reply(301, '', { headers: { location: 'https://www.aanbieder-a.example:8443/a.json' } });
    expect(await get('/a.json')).toMatchObject({ ok: false, code: 'port' });
  });
  it('stopt na drie doorverwijzingen', async () => {
    for (let i = 0; i < 4; i++) pool.intercept({ path: `/r${i}.json`, method: 'GET' }).reply(302, '', { headers: { location: `/r${i + 1}.json` } });
    pool.intercept({ path: '/r4.json', method: 'GET' }).reply(200, '{}', { headers: json });
    expect(await get('/r0.json')).toMatchObject({ ok: false, code: 'too-many-redirects' });
  });
  it('weigert een verkeerd Content-Type', async () => {
    pool.intercept({ path: '/a.json', method: 'GET' }).reply(200, '<html></html>', { headers: { 'content-type': 'text/html' } });
    expect(await get('/a.json')).toMatchObject({ ok: false, code: 'content-type' });
  });
  it('weigert te groot volgens Content-Length', async () => {
    pool.intercept({ path: '/a.json', method: 'GET' }).reply(200, '{}', { headers: { ...json, 'content-length': String(SAFE_FETCH_LIMITS.maxBytes + 1) } });
    expect(await get('/a.json')).toMatchObject({ ok: false, code: 'too-large' });
  });
  it('weigert te groot tijdens het lezen (zonder of met onjuiste Content-Length)', async () => {
    pool.intercept({ path: '/a.json', method: 'GET' }).reply(200, 'x'.repeat(2000), { headers: json });
    expect(await get('/a.json', { maxBytes: 1000 })).toMatchObject({ ok: false, code: 'too-large' });
  });
  it('geeft een time-out bij een trage server', async () => {
    pool.intercept({ path: '/a.json', method: 'GET' }).reply(200, '{}', { headers: json }).delay(500);
    expect(await get('/a.json', { timeoutMs: 100 })).toMatchObject({ ok: false, code: 'timeout' });
  });
  it('meldt een HTTP-foutstatus', async () => {
    pool.intercept({ path: '/a.json', method: 'GET' }).reply(404, 'niet gevonden');
    expect(await get('/a.json')).toMatchObject({ ok: false, code: 'http-status', status: 404 });
  });
  it('accepteert voor logo\'s alleen afbeeldingen', async () => {
    pool.intercept({ path: '/logo.png', method: 'GET' }).reply(200, 'x', { headers: { 'content-type': 'image/png' } });
    pool.intercept({ path: '/logo.json', method: 'GET' }).reply(200, '{}', { headers: json });
    expect((await safeFetch(`${HOST}/logo.png`, { accept: 'image', dispatcher: agent })).ok).toBe(true);
    expect(await safeFetch(`${HOST}/logo.json`, { accept: 'image', dispatcher: agent })).toMatchObject({ ok: false, code: 'content-type' });
  });
});
