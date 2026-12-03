/**
 * Route A: bron registreren, ophalen, publiceren en fouten afhandelen (PLAN.md §7, M3).
 * Het netwerk wordt nagebootst met undici's MockAgent; er gaat niets het internet op.
 */
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { eq } from 'drizzle-orm';
import { MockAgent } from 'undici';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Database } from '../../src/server/db/client';
import { fetchLog, offeringDrafts, offeringVersions, providers, sources } from '../../src/server/db/schema';
import { captureMailForTests, type MailMessage } from '../../src/server/mail';
import { loadDraft, latestVersion } from '../../src/server/services/draft';
import { decideDomain, refreshSource, registerSource, runSourceChecks, withdrawSource, type FetchHooks } from '../../src/server/services/sources';
import { runDailyTasks } from '../../src/server/jobs';
import { loadSession, type SessionUser } from '../../src/server/auth';
import { sessions, users } from '../../src/server/db/schema';
import { freshDatabase, readJson, clone } from '../helpers';
import BronPage from '../../src/pages/portaal/bron.astro';
import AdminPage from '../../src/pages/portaal/beheer/bronnen.astro';

const ORIGIN = 'http://localhost';
const B_HOST = 'https://www.aanbieder-b.example';
const B_URL = `${B_HOST}/.well-known/data-space-offering.json`;
const JSON_HEADERS = { 'content-type': 'application/json' };
const DAY = 86_400_000;

let database: Database;
let mail: MailMessage[];
let agent: MockAgent;
let hooks: FetchHooks;
let container: AstroContainer;

beforeAll(async () => {
  container = await AstroContainer.create();
});
beforeEach(async () => {
  database = await freshDatabase();
  mail = captureMailForTests();
  agent = new MockAgent();
  agent.disableNetConnect();
  hooks = { dispatcher: agent };
});
afterEach(async () => {
  await agent.close();
  await database.close();
});

const db = () => database.db;
async function provider(slug: string) {
  const [p] = await db().select().from(providers).where(eq(providers.slug, slug));
  return p!;
}
const docB = () => clone(readJson('seed/providers/aanbieder-b.json'));
function serve(body: unknown, opts: { status?: number; headers?: Record<string, string>; times?: number } = {}) {
  const scope = agent
    .get(B_HOST)
    .intercept({ path: '/.well-known/data-space-offering.json', method: 'GET' })
    .reply(opts.status ?? 200, typeof body === 'string' ? body : JSON.stringify(body), { headers: { ...JSON_HEADERS, ...opts.headers } });
  if (opts.times) scope.times(opts.times);
}
const versions = async (providerId: string) => (await db().select().from(offeringVersions).where(eq(offeringVersions.providerId, providerId))).length;

describe('bron registreren op het eigen domein', () => {
  it('haalt direct op, publiceert en zet de aanbieder op route A', async () => {
    const b = await provider('aanbieder-b');
    await loadDraft(db(), b.id); // er is een concept (route B)
    const doc = docB();
    doc.provider.description = 'Nieuwe omschrijving uit het eigen bestand.';
    serve(doc, { headers: { etag: '"v1"' } });
    const r = await registerSource(db(), b.id, B_URL, { actor: 'demo@aanbieder-b.example', origin: ORIGIN, hooks });
    expect(r).toMatchObject({ domainStatus: 'match', result: 'ok', active: true });
    const after = await provider('aanbieder-b');
    expect(after.route).toBe('file');
    expect(after.sourceUrl).toBe(B_URL);
    const v = await latestVersion(db(), b.id);
    expect(v!.source).toBe('file');
    expect((v!.document as any).provider.description).toBe('Nieuwe omschrijving uit het eigen bestand.');
    expect(await db().select().from(offeringDrafts).where(eq(offeringDrafts.providerId, b.id))).toHaveLength(0);
    const [log] = await db().select().from(fetchLog).where(eq(fetchLog.providerId, b.id));
    expect(log).toMatchObject({ trigger: 'register', result: 'ok', httpStatus: 200, url: B_URL });
    const [src] = await db().select().from(sources).where(eq(sources.providerId, b.id));
    expect(src!.etag).toBe('"v1"');
  });

  it('weigert een URL die niet aan de veiligheidsregels voldoet', async () => {
    const b = await provider('aanbieder-b');
    await expect(registerSource(db(), b.id, 'http://www.aanbieder-b.example/x.json', { actor: 'x', origin: ORIGIN, hooks })).rejects.toThrow(/https/i);
    await expect(registerSource(db(), b.id, 'https://10.0.0.1/x.json', { actor: 'x', origin: ORIGIN, hooks })).rejects.toThrow();
  });
});

describe('ongeldige bestanden: de vorige versie blijft staan', () => {
  it('een afwijkend registrationId wordt niet gepubliceerd', async () => {
    const b = await provider('aanbieder-b');
    const before = await latestVersion(db(), b.id);
    const doc = docB();
    doc.provider.registrationId = '0106:00000001'; // dat is aanbieder A
    serve(doc);
    const r = await registerSource(db(), b.id, B_URL, { actor: 'x', origin: ORIGIN, hooks });
    expect(r.result).toBe('invalid');
    expect(r.issues.some((i) => i.severity === 'error' && /registrationId/.test(`${i.path} ${i.message}`))).toBe(true);
    expect((await latestVersion(db(), b.id))!.id).toBe(before!.id);
    expect((await provider('aanbieder-b')).route).toBe('portal'); // nog niet overgegaan
  });

  it('ongeldige JSON en een schemafout laten de laatste geldige versie van route A staan', async () => {
    const b = await provider('aanbieder-b');
    serve(docB());
    await registerSource(db(), b.id, B_URL, { actor: 'x', origin: ORIGIN, hooks });
    const good = await latestVersion(db(), b.id);
    const count = await versions(b.id);

    serve('{"schemaVersion": ');
    expect((await refreshSource(db(), b.id, 'daily', { origin: ORIGIN, hooks })).result).toBe('invalid');
    const broken = docB();
    delete broken.capabilities;
    serve(broken);
    expect((await refreshSource(db(), b.id, 'daily', { origin: ORIGIN, hooks })).result).toBe('invalid');
    serve('[' .repeat(100) + ']'.repeat(100));
    expect((await refreshSource(db(), b.id, 'daily', { origin: ORIGIN, hooks })).result).toBe('invalid');

    expect((await latestVersion(db(), b.id))!.id).toBe(good!.id);
    expect(await versions(b.id)).toBe(count);
    expect((await provider('aanbieder-b')).route).toBe('file');
    const [src] = await db().select().from(sources).where(eq(sources.providerId, b.id));
    expect(src!.failingSince).not.toBeNull();
  });

  it('een onbereikbare bron laat de versie ook staan', async () => {
    const b = await provider('aanbieder-b');
    serve(docB());
    await registerSource(db(), b.id, B_URL, { actor: 'x', origin: ORIGIN, hooks });
    const good = await latestVersion(db(), b.id);
    serve('niet gevonden', { status: 404, headers: { 'content-type': 'text/plain' } });
    const r = await refreshSource(db(), b.id, 'daily', { origin: ORIGIN, hooks });
    expect(r).toMatchObject({ result: 'unreachable', active: true });
    expect((await latestVersion(db(), b.id))!.id).toBe(good!.id);
  });
});

describe('e-mail bij fouten', () => {
  it('stuurt één e-mail per nieuwe fout, en niet bij handmatig verversen', async () => {
    const b = await provider('aanbieder-b');
    serve(docB());
    await registerSource(db(), b.id, B_URL, { actor: 'x', origin: ORIGIN, hooks });
    mail.length = 0;

    serve('kapot', { times: 2 });
    await refreshSource(db(), b.id, 'daily', { origin: ORIGIN, hooks });
    await refreshSource(db(), b.id, 'daily', { origin: ORIGIN, hooks, now: new Date(Date.now() + DAY) });
    expect(mail).toHaveLength(1);
    expect(mail[0]!.to).toBe('demo@aanbieder-b.example');
    expect(mail[0]!.text).toContain(`${ORIGIN}/portaal/bron`);

    // Andere fout: nieuwe e-mail.
    serve('niet gevonden', { status: 404, headers: { 'content-type': 'text/plain' } });
    await refreshSource(db(), b.id, 'daily', { origin: ORIGIN, hooks, now: new Date(Date.now() + 2 * DAY) });
    expect(mail).toHaveLength(2);

    // Handmatig: de fout staat op het scherm, geen e-mail.
    serve('kapot');
    await refreshSource(db(), b.id, 'manual', { origin: ORIGIN, hooks, now: new Date(Date.now() + 3 * DAY) });
    expect(mail).toHaveLength(2);

    // Weer goed, daarna dezelfde fout opnieuw: weer een e-mail.
    serve(docB());
    expect((await refreshSource(db(), b.id, 'daily', { origin: ORIGIN, hooks, now: new Date(Date.now() + 4 * DAY) })).result).toBe('unchanged');
    serve('kapot');
    await refreshSource(db(), b.id, 'daily', { origin: ORIGIN, hooks, now: new Date(Date.now() + 5 * DAY) });
    expect(mail).toHaveLength(3);
  });
});

describe('verversen', () => {
  it('kan handmatig hooguit één keer per minuut', async () => {
    const b = await provider('aanbieder-b');
    serve(docB(), { times: 2 });
    await registerSource(db(), b.id, B_URL, { actor: 'x', origin: ORIGIN, hooks });
    const now = new Date();
    expect((await refreshSource(db(), b.id, 'manual', { origin: ORIGIN, hooks, now })).result).toBe('unchanged');
    expect((await refreshSource(db(), b.id, 'manual', { origin: ORIGIN, hooks, now: new Date(now.getTime() + 10_000) })).result).toBe('limited');
    serve(docB());
    expect((await refreshSource(db(), b.id, 'manual', { origin: ORIGIN, hooks, now: new Date(now.getTime() + 61_000) })).result).toBe('unchanged');
  });

  it('vraagt voorwaardelijk op en verwerkt 304 als bevestiging', async () => {
    const b = await provider('aanbieder-b');
    serve(docB(), { headers: { etag: '"v1"' } });
    await registerSource(db(), b.id, B_URL, { actor: 'x', origin: ORIGIN, hooks });
    agent.get(B_HOST).intercept({ path: '/.well-known/data-space-offering.json', method: 'GET', headers: { 'if-none-match': '"v1"' } }).reply(304, '');
    const later = new Date(Date.now() + 7 * DAY);
    expect((await refreshSource(db(), b.id, 'daily', { origin: ORIGIN, hooks, now: later })).result).toBe('unchanged');
    expect((await provider('aanbieder-b')).lastConfirmedAt!.getTime()).toBe(later.getTime());
  });
});

describe('afwijkend domein', () => {
  const CDN = 'https://cdn.hosting.example/aanbieder-b/offering.json';

  it('wacht op goedkeuring, haalt niets op en mailt de beheerder', async () => {
    const b = await provider('aanbieder-b');
    const r = await registerSource(db(), b.id, CDN, { actor: 'demo@aanbieder-b.example', origin: ORIGIN, hooks });
    expect(r).toMatchObject({ domainStatus: 'pending_approval', result: 'skipped' });
    expect(await db().select().from(fetchLog)).toHaveLength(0);
    expect(mail.map((m) => m.to)).toEqual(['info@coe-dsc.nl']);
    expect((await refreshSource(db(), b.id, 'daily', { origin: ORIGIN, hooks })).result).toBe('skipped');
    expect((await runSourceChecks(db(), { origin: ORIGIN, hooks })).results[b.id]).toBeUndefined();
  });

  it('haalt na goedkeuring direct op en mailt de aanbieder', async () => {
    const b = await provider('aanbieder-b');
    await registerSource(db(), b.id, CDN, { actor: 'x', origin: ORIGIN, hooks });
    mail.length = 0;
    agent.get('https://cdn.hosting.example').intercept({ path: '/aanbieder-b/offering.json', method: 'GET' }).reply(200, JSON.stringify(docB()), { headers: JSON_HEADERS });
    const r = await decideDomain(db(), b.id, true, { actor: 'beheer@dssp-demo.example', origin: ORIGIN, hooks });
    expect(r).toMatchObject({ result: 'unchanged', active: true }); // zelfde inhoud als de gepubliceerde versie
    expect((await provider('aanbieder-b')).route).toBe('file');
    expect(mail.map((m) => m.to)).toContain('demo@aanbieder-b.example');
  });

  it('na afwijzing wordt niet opgehaald', async () => {
    const b = await provider('aanbieder-b');
    await registerSource(db(), b.id, CDN, { actor: 'x', origin: ORIGIN, hooks });
    expect(await decideDomain(db(), b.id, false, { actor: 'beheer', origin: ORIGIN, hooks })).toBeNull();
    expect((await refreshSource(db(), b.id, 'daily', { origin: ORIGIN, hooks })).result).toBe('skipped');
    await expect(decideDomain(db(), b.id, true, { actor: 'beheer', origin: ORIGIN, hooks })).rejects.toThrow(/wacht niet/);
  });
});

describe('terug naar route B', () => {
  it('maakt van de laatst gepubliceerde versie het concept en stopt met ophalen', async () => {
    const b = await provider('aanbieder-b');
    const doc = docB();
    doc.provider.description = 'Uit het bestand.';
    serve(doc);
    await registerSource(db(), b.id, B_URL, { actor: 'x', origin: ORIGIN, hooks });
    await withdrawSource(db(), b.id, 'demo@aanbieder-b.example');
    const after = await provider('aanbieder-b');
    expect(after).toMatchObject({ route: 'portal', sourceUrl: null });
    const draft = await loadDraft(db(), b.id);
    expect((draft!.document as any).provider.description).toBe('Uit het bestand.');
    expect(await db().select().from(sources).where(eq(sources.providerId, b.id))).toHaveLength(0);
  });
});

describe('dagelijkse ronde en markering na 30 dagen', () => {
  it('markeert een route-A-bron die 30 dagen faalt en waarschuwt de beheerder één keer', async () => {
    // aanbieder-a staat in de seed op route A met een onbereikbare .example-URL.
    const a = await provider('aanbieder-a');
    const t0 = new Date('2026-12-01T03:00:00Z');
    await runDailyTasks(db(), { origin: ORIGIN, now: t0, hooks });
    expect((await provider('aanbieder-a')).unconfirmedSince).toBeNull();
    const providerMails = mail.filter((m) => m.to === 'demo@aanbieder-a.example');
    expect(providerMails).toHaveLength(1);

    const t31 = new Date(t0.getTime() + 31 * DAY);
    const r = await runSourceChecks(db(), { origin: ORIGIN, now: t31, hooks });
    expect(r).toMatchObject({ failing: 1, adminNotified: 1 });
    expect((await provider('aanbieder-a')).unconfirmedSince!.getTime()).toBe(t31.getTime());
    const adminMails = mail.filter((m) => m.to === 'info@coe-dsc.nl');
    expect(adminMails).toHaveLength(1);
    expect(adminMails[0]!.text).toContain('Aanbieder A B.V.');

    await runSourceChecks(db(), { origin: ORIGIN, now: new Date(t31.getTime() + DAY), hooks });
    expect(mail.filter((m) => m.to === 'info@coe-dsc.nl')).toHaveLength(1);
    expect(mail.filter((m) => m.to === 'demo@aanbieder-a.example')).toHaveLength(1); // zelfde fout: geen nieuwe mail
    expect(a.route).toBe('file');
  });

  it('ruimt ophaalhistorie ouder dan 180 dagen op', async () => {
    const a = await provider('aanbieder-a');
    await db().insert(fetchLog).values({ providerId: a.id, at: new Date('2026-01-01T00:00:00Z'), trigger: 'daily', url: 'https://x.example/', durationMs: 5, result: 'ok' });
    await runDailyTasks(db(), { origin: ORIGIN, now: new Date('2026-12-01T03:00:00Z'), hooks });
    const rows = await db().select().from(fetchLog).where(eq(fetchLog.providerId, a.id));
    expect(rows.every((r) => r.at.getTime() > new Date('2026-06-01').getTime())).toBe(true);
  });
});

// --- Pagina's ------------------------------------------------------------------

async function sessionFor(email: string): Promise<SessionUser> {
  const [u] = await db().select().from(users).where(eq(users.email, email));
  const id = `test-${email}`;
  const { createHash } = await import('node:crypto');
  await db().insert(sessions).values({ idHash: createHash('sha256').update(id).digest('hex'), userId: u!.id, expiresAt: new Date(Date.now() + 3600_000) });
  return (await loadSession(db(), id))!;
}
async function render(component: any, path: string, user: SessionUser, form?: Record<string, string>) {
  let init: RequestInit | undefined;
  if (form) {
    const body = new FormData();
    for (const [k, v] of Object.entries(form)) body.append(k, v);
    init = { method: 'POST', body };
  }
  const res = await container.renderToResponse(component, { request: new Request(`${ORIGIN}${path}`, init), locals: { user } });
  return { status: res.status, location: res.headers.get('location'), html: await res.text() };
}

describe('pagina Bron en beheerpagina', () => {
  it('toont de bron en historie van aanbieder A', async () => {
    const a = await provider('aanbieder-a');
    await refreshSource(db(), a.id, 'daily', { origin: ORIGIN, hooks });
    const user = await sessionFor('demo@aanbieder-a.example');
    const r = await render(BronPage, '/portaal/bron', user);
    expect(r.status).toBe(200);
    expect(r.html).toContain('https://www.aanbieder-a.example/.well-known/data-space-offering.json');
    expect(r.html).toContain('Ophaalhistorie');
    expect(r.html).toContain('Niet bereikbaar');
    expect(r.html).toContain('Terug naar invullen in de portal');
  });

  it('vraagt de verklaring voordat een URL wordt geregistreerd', async () => {
    const user = await sessionFor('demo@aanbieder-b.example');
    const r = await render(BronPage, '/portaal/bron', user, { _action: 'register', url: 'https://cdn.hosting.example/b.json' });
    expect(r.html).toContain('Vink de verklaring aan.');
    expect(await db().select().from(sources).where(eq(sources.providerId, user.provider!.id))).toHaveLength(0);
    const ok = await render(BronPage, '/portaal/bron', user, { _action: 'register', url: 'https://cdn.hosting.example/b.json', declaration: '1' });
    expect(ok.html).toContain('wacht op goedkeuring');
  });

  it('beheerpagina is alleen voor beheerders, en verwerkt een afwijzing', async () => {
    const b = await provider('aanbieder-b');
    await registerSource(db(), b.id, 'https://cdn.hosting.example/b.json', { actor: 'x', origin: ORIGIN, hooks });
    const providerUser = await sessionFor('demo@aanbieder-b.example');
    expect((await render(AdminPage, '/portaal/beheer/bronnen', providerUser)).status).toBe(404);
    const admin = await sessionFor('beheer@dssp-demo.example');
    const page = await render(AdminPage, '/portaal/beheer/bronnen', admin);
    expect(page.html).toContain('https://cdn.hosting.example/b.json');
    const r = await render(AdminPage, '/portaal/beheer/bronnen', admin, { _action: 'reject', provider: b.id });
    expect(r.status).toBe(303);
    const [src] = await db().select().from(sources).where(eq(sources.providerId, b.id));
    expect(src!.domainStatus).toBe('rejected');
  });
});

describe('afwijkend domein, nogmaals opgegeven', () => {
  it('mailt de beheerder niet twee keer voor dezelfde wachtende URL', async () => {
    const b = await provider('aanbieder-b');
    await registerSource(db(), b.id, 'https://cdn.hosting.example/b.json', { actor: 'x', origin: ORIGIN, hooks });
    await registerSource(db(), b.id, 'https://cdn.hosting.example/b.json', { actor: 'x', origin: ORIGIN, hooks });
    expect(mail.filter((m) => m.to === 'info@coe-dsc.nl')).toHaveLength(1);
  });
});
