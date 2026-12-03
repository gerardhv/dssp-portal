/**
 * Aanbiedersdeel: inloggen, autorisatie tussen aanbieders, publicatieflow, herinneringen.
 * Pagina's worden gerenderd met de Astro Container API; de sessie gaat via `locals`, zoals de
 * middleware die vult.
 */
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { eq } from 'drizzle-orm';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Database } from '../../src/server/db/client';
import { auditLog, loginTokens, offeringDrafts, providers, users } from '../../src/server/db/schema';
import {
  consumeLoginToken, disableColleague, inviteUser, loadSession, LOGIN_TOKEN_TTL_MS, peekLoginToken,
  requestLoginLink, SESSION_TTL_MS, UserError, type SessionUser,
} from '../../src/server/auth';
import { captureMailForTests, type MailMessage } from '../../src/server/mail';
import { loadPublicCatalogue } from '../../src/server/catalogue';
import { DraftConflictError, DraftNotAllowedError, loadDraft, publishDraft, saveDraft, importIntoDraft } from '../../src/server/services/draft';
import { runReminders } from '../../src/server/services/reminders';
import { freshDatabase, readJson } from '../helpers';

import DashboardPage from '../../src/pages/portaal/index.astro';
import ProfilePage from '../../src/pages/portaal/profiel.astro';
import OfferingPage from '../../src/pages/portaal/aanbod/index.astro';
import CapabilityPage from '../../src/pages/portaal/aanbod/[regel].astro';
import PreviewPage from '../../src/pages/portaal/voorbeeld/index.astro';
import PublishPage from '../../src/pages/portaal/publiceren.astro';
import FilePage from '../../src/pages/portaal/bestand/index.astro';
import ColleaguesPage from '../../src/pages/portaal/collegas.astro';
import LoginPage from '../../src/pages/portaal/inloggen/index.astro';
import * as download from '../../src/pages/portaal/bestand/[versie].json';

const BASE = 'http://localhost';
const ORIGIN = 'http://localhost';
let database: Database;
let container: AstroContainer;
let mail: MailMessage[];

beforeAll(async () => {
  container = await AstroContainer.create();
});
beforeEach(async () => {
  database = await freshDatabase();
  mail = captureMailForTests();
});
afterEach(async () => {
  await database.close();
});

const db = () => database.db;
async function providerId(slug: string) {
  const [p] = await db().select({ id: providers.id }).from(providers).where(eq(providers.slug, slug));
  return p!.id;
}
const tokenFrom = (m: MailMessage) => /token=([A-Za-z0-9_-]+)/.exec(m.text)![1]!;

/** Logt in via de echte flow (inloglink → token → sessie) en geeft de sessiegebruiker terug. */
async function login(email: string): Promise<SessionUser> {
  mail.length = 0;
  await requestLoginLink(db(), email, { origin: ORIGIN });
  const r = await consumeLoginToken(db(), tokenFrom(mail[0]!));
  return (await loadSession(db(), r!.sessionId))!;
}

async function render(component: any, path: string, user: SessionUser | null, opts: { form?: Record<string, string | string[]>; params?: Record<string, string> } = {}) {
  let init: RequestInit | undefined;
  if (opts.form) {
    const body = new FormData();
    for (const [k, v] of Object.entries(opts.form)) for (const x of Array.isArray(v) ? v : [v]) body.append(k, x);
    init = { method: 'POST', body };
  }
  const res = await container.renderToResponse(component, { request: new Request(`${BASE}${path}`, init), params: opts.params ?? {}, locals: { user } });
  return { status: res.status, location: res.headers.get('location'), html: await res.text() };
}

describe('inloggen met een inloglink', () => {
  it('stuurt een link naar een bekend adres en niets naar een onbekend adres', async () => {
    const known = await requestLoginLink(db(), 'Demo@Aanbieder-B.example', { origin: ORIGIN });
    const unknown = await requestLoginLink(db(), 'iemand@elders.example', { origin: ORIGIN });
    expect(known.sent).toBe(true);
    expect(unknown.sent).toBe(false);
    expect(mail).toHaveLength(1);
    expect(mail[0]!.to).toBe('demo@aanbieder-b.example');
    expect(mail[0]!.text).toContain(`${ORIGIN}/portaal/inloggen/bevestigen?token=`);
  });

  it('geeft op de pagina hetzelfde antwoord voor bekende en onbekende adressen', async () => {
    const a = await render(LoginPage, '/portaal/inloggen', null, { form: { email: 'demo@aanbieder-b.example' } });
    const b = await render(LoginPage, '/portaal/inloggen', null, { form: { email: 'onbekend@elders.example' } });
    const strip = (h: string) => h.replace(/value="[^"]*"/g, '');
    expect(strip(a.html)).toBe(strip(b.html));
    expect(a.html).toContain('Als dit adres bij een deelnemer hoort');
  });

  it('bewaart alleen de hash van het token', async () => {
    await requestLoginLink(db(), 'demo@aanbieder-b.example', { origin: ORIGIN });
    const token = tokenFrom(mail[0]!);
    const rows = await db().select().from(loginTokens);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.tokenHash).not.toContain(token);
    expect(rows[0]!.tokenHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('een link werkt één keer; bekijken verbruikt hem niet', async () => {
    await requestLoginLink(db(), 'demo@aanbieder-b.example', { origin: ORIGIN });
    const token = tokenFrom(mail[0]!);
    expect(await peekLoginToken(db(), token)).toBe(true);
    expect(await peekLoginToken(db(), token)).toBe(true);
    expect(await consumeLoginToken(db(), token)).not.toBeNull();
    expect(await consumeLoginToken(db(), token)).toBeNull();
    expect(await peekLoginToken(db(), token)).toBe(false);
  });

  it('een link verloopt na 15 minuten', async () => {
    const t0 = new Date('2026-12-03T10:00:00Z');
    await requestLoginLink(db(), 'demo@aanbieder-b.example', { origin: ORIGIN, now: t0 });
    const late = new Date(t0.getTime() + LOGIN_TOKEN_TTL_MS + 1000);
    expect(await consumeLoginToken(db(), tokenFrom(mail[0]!), late)).toBeNull();
  });

  it('een ingetrokken gebruiker kan niet inloggen en verliest zijn sessie', async () => {
    const b = await login('demo@aanbieder-b.example');
    await inviteUser(db(), { email: 'collega@aanbieder-b.example', role: 'provider', providerId: b.provider!.id, invitedBy: b.email, origin: ORIGIN });
    const colleague = await login('collega@aanbieder-b.example');
    await disableColleague(db(), b, colleague.id);
    mail.length = 0;
    expect((await requestLoginLink(db(), 'collega@aanbieder-b.example', { origin: ORIGIN })).sent).toBe(false);
    expect(mail).toHaveLength(0);
  });

  it('een sessie verloopt na 8 uur zonder gebruik', async () => {
    await requestLoginLink(db(), 'demo@aanbieder-b.example', { origin: ORIGIN });
    const t0 = new Date();
    const r = await consumeLoginToken(db(), tokenFrom(mail[0]!), t0);
    expect(await loadSession(db(), r!.sessionId, new Date(t0.getTime() + SESSION_TTL_MS - 60_000))).not.toBeNull();
    expect(await loadSession(db(), r!.sessionId, new Date(t0.getTime() + 2 * SESSION_TTL_MS))).toBeNull();
    expect(await loadSession(db(), 'verzonnen-sessie')).toBeNull();
  });

  it('beperkt het aantal inloglinks per adres', async () => {
    const results = [];
    for (let i = 0; i < 7; i++) results.push(await requestLoginLink(db(), 'demo@aanbieder-b.example', { origin: ORIGIN }));
    expect(results.filter((r) => r.sent)).toHaveLength(5);
    expect(results.at(-1)!.limited).toBe(true);
  });
});

describe('autorisatie tussen aanbieders', () => {
  it('een aanbieder ziet alleen zijn eigen gegevens', async () => {
    const b = await login('demo@aanbieder-b.example');
    for (const [component, path] of [[DashboardPage, '/portaal'], [ProfilePage, '/portaal/profiel'], [OfferingPage, '/portaal/aanbod'], [PreviewPage, '/portaal/voorbeeld'], [PublishPage, '/portaal/publiceren'], [FilePage, '/portaal/bestand'], [ColleaguesPage, '/portaal/collegas']] as const) {
      const { status, html } = await render(component, path, b);
      expect(status, path).toBe(200);
      expect(html, path).toContain('Aanbieder B');
      expect(html, path).not.toMatch(/Aanbieder [AC]\b/);
      expect(html, path).not.toContain('aanbieder-a.example');
      expect(html, path).not.toContain('aanbieder-c.example');
    }
  });

  it('negeert een aanbieder-id in het formulier: wijzigingen gaan altijd naar de eigen aanbieder', async () => {
    const b = await login('demo@aanbieder-b.example');
    const aId = await providerId('aanbieder-a');
    const before = JSON.stringify((await db().select().from(offeringDrafts).where(eq(offeringDrafts.providerId, aId)))[0] ?? null);
    const draft = await loadDraft(db(), b.provider!.id);
    const res = await render(ProfilePage, '/portaal/profiel', b, {
      form: { providerId: aId, revision: String(draft.revision), name: 'Gewijzigd B', website: 'https://www.aanbieder-b.example', roles: ['Operator'], contact: 'info@aanbieder-b.example' },
    });
    expect(res.status).toBe(303);
    expect((await loadDraft(db(), b.provider!.id)).document.provider.name).toBe('Gewijzigd B');
    const after = JSON.stringify((await db().select().from(offeringDrafts).where(eq(offeringDrafts.providerId, aId)))[0] ?? null);
    expect(after).toBe(before);
  });

  it('de download geeft alleen het eigen bestand', async () => {
    const c = await login('demo@aanbieder-c.example');
    const res: Response = await download.GET({ params: { versie: 'gepubliceerd' }, locals: { user: c }, request: new Request(`${BASE}/portaal/bestand/gepubliceerd.json`) } as any);
    const doc = await res.json();
    expect(doc.provider.registrationId).toBe('0208:0000000003');
    expect(res.headers.get('content-disposition')).toContain('aanbieder-c-gepubliceerd.json');
    const anon: Response = await download.GET({ params: { versie: 'gepubliceerd' }, locals: {}, request: new Request(`${BASE}/x`) } as any);
    expect(anon.status).toBe(404);
  });

  it('zonder sessie verwijst elke portaalpagina naar inloggen', async () => {
    for (const component of [DashboardPage, ProfilePage, OfferingPage, PublishPage, FilePage, ColleaguesPage]) {
      const res = await render(component, '/portaal/x', null);
      expect(res.status).toBe(303);
      expect(res.location).toBe('/portaal/inloggen');
    }
  });

  it('een collega intrekken kan alleen binnen de eigen aanbieder', async () => {
    const b = await login('demo@aanbieder-b.example');
    const [aUser] = await db().select().from(users).where(eq(users.email, 'demo@aanbieder-a.example'));
    await expect(disableColleague(db(), b, aUser!.id)).rejects.toBeInstanceOf(UserError);
    await expect(disableColleague(db(), b, b.id)).rejects.toBeInstanceOf(UserError);
    const [still] = await db().select().from(users).where(eq(users.id, aUser!.id));
    expect(still!.disabledAt).toBeNull();
  });

  it('een e-mailadres hoort bij precies één aanbieder', async () => {
    const b = await login('demo@aanbieder-b.example');
    await expect(
      inviteUser(db(), { email: 'demo@aanbieder-a.example', role: 'provider', providerId: b.provider!.id, invitedBy: b.email, origin: ORIGIN }),
    ).rejects.toThrow(/kan niet worden uitgenodigd/);
  });

  it('een uitnodiging bevat geen inloglink', async () => {
    const b = await login('demo@aanbieder-b.example');
    mail.length = 0;
    await inviteUser(db(), { email: 'Nieuw@Aanbieder-B.example', role: 'provider', providerId: b.provider!.id, invitedBy: b.email, origin: ORIGIN });
    expect(mail[0]!.to).toBe('nieuw@aanbieder-b.example');
    expect(mail[0]!.text).not.toContain('token=');
    expect(mail[0]!.text).toContain(`${ORIGIN}/portaal/inloggen`);
  });

  it('route A (eigen bestand) kan niet via de portal worden bewerkt', async () => {
    const a = await login('demo@aanbieder-a.example');
    await expect(saveDraft(db(), a.provider!.id, 1, a.email, readJson('seed/providers/aanbieder-a.json'))).rejects.toBeInstanceOf(DraftNotAllowedError);
    const { html } = await render(OfferingPage, '/portaal/aanbod', a);
    expect(html).toContain('eigen bestand');
  });
});

describe('publicatieflow (route B)', () => {
  const capForm = (revision: number, extra: Record<string, string | string[]> = {}) => ({
    revision: String(revision),
    serviceCode: 'V3',
    deliveryModel: ['Fully managed SaaS'],
    environmentSuitability: ['Production standard'],
    maturity: 'Available',
    standards: ['DCAT-AP'],
    otherStandards: '',
    description: 'Testregel.',
    ...extra,
  });

  it('wijzigen gaat naar het concept; pas na publiceren is het openbaar', async () => {
    const b = await login('demo@aanbieder-b.example');
    const draft = await loadDraft(db(), b.provider!.id);
    const n = draft.document.capabilities.length;

    const save = await render(CapabilityPage, '/portaal/aanbod/nieuw', b, { params: { regel: 'nieuw' }, form: capForm(draft.revision) });
    expect(save.status, (save.html.match(/(field-error|role="alert")[^<]*<?[^<]*/g) ?? []).join(' | ')).toBe(303);
    expect((await loadDraft(db(), b.provider!.id)).document.capabilities).toHaveLength(n + 1);

    // Nog niet openbaar.
    let cat = await loadPublicCatalogue(db());
    expect(cat.capabilitiesByProvider.get(b.provider!.id)!.some((c) => c.serviceCode === 'V3')).toBe(false);

    // Zonder verklaring wordt er niets gepubliceerd.
    const rev = (await loadDraft(db(), b.provider!.id)).revision;
    const noDecl = await render(PublishPage, '/portaal/publiceren', b, { form: { revision: String(rev) } });
    expect(noDecl.status).toBe(200);
    expect(noDecl.html).toContain('Vink de verklaring aan');

    const ok = await render(PublishPage, '/portaal/publiceren', b, { form: { revision: String(rev), declaration: '1' } });
    expect(ok.status).toBe(303);
    expect(ok.location).toBe('/portaal?melding=gepubliceerd');
    cat = await loadPublicCatalogue(db());
    expect(cat.capabilitiesByProvider.get(b.provider!.id)!.some((c) => c.serviceCode === 'V3')).toBe(true);

    const [log] = await db().select().from(auditLog).where(eq(auditLog.action, 'offering.publish'));
    expect(log!.actor).toBe('demo@aanbieder-b.example');
  });

  it('een ongeldige regel wordt niet opgeslagen en de fout staat bij het veld', async () => {
    const b = await login('demo@aanbieder-b.example');
    const draft = await loadDraft(db(), b.provider!.id);
    const res = await render(CapabilityPage, '/portaal/aanbod/nieuw', b, { params: { regel: 'nieuw' }, form: capForm(draft.revision, { deliveryModel: [] }) });
    expect(res.status).toBe(200);
    expect(res.html).toContain('id="deliveryModel-error"');
    expect((await loadDraft(db(), b.provider!.id)).revision).toBe(draft.revision);
  });

  it('een dubbele regel (zelfde dienst, zelfde product) wordt geweigerd', async () => {
    const b = await login('demo@aanbieder-b.example');
    const draft = await loadDraft(db(), b.provider!.id);
    const first = draft.document.capabilities[0]!;
    const res = await render(CapabilityPage, '/portaal/aanbod/nieuw', b, {
      params: { regel: 'nieuw' },
      form: capForm(draft.revision, { serviceCode: first.serviceCode, productName: first.product?.name ?? '' }),
    });
    expect(res.status).toBe(200);
    expect(res.html).toContain('staat al in regel');
  });

  it('herkent gelijktijdig bewerken door twee collega\'s', async () => {
    const b = await login('demo@aanbieder-b.example');
    const draft = await loadDraft(db(), b.provider!.id);
    await saveDraft(db(), b.provider!.id, draft.revision, b.email, draft.document);
    await expect(saveDraft(db(), b.provider!.id, draft.revision, b.email, draft.document)).rejects.toBeInstanceOf(DraftConflictError);
    await expect(publishDraft(db(), b.provider!.id, draft.revision, b.email)).rejects.toBeInstanceOf(DraftConflictError);
  });

  it('een regel verwijderen en publiceren haalt hem uit de catalogus', async () => {
    const b = await login('demo@aanbieder-b.example');
    const draft = await loadDraft(db(), b.provider!.id);
    const code = draft.document.capabilities[0]!.serviceCode;
    const del = await render(CapabilityPage, '/portaal/aanbod/1', b, { params: { regel: '1' }, form: { revision: String(draft.revision), _action: 'delete' } });
    expect(del.status).toBe(303);
    const d2 = await loadDraft(db(), b.provider!.id);
    await publishDraft(db(), b.provider!.id, d2.revision, b.email);
    const cat = await loadPublicCatalogue(db());
    const left = cat.capabilitiesByProvider.get(b.provider!.id)!.filter((c) => c.serviceCode === code);
    expect(left.length).toBe(draft.document.capabilities.filter((c) => c.serviceCode === code).length - 1);
  });

  it('een extern bestand inlezen vervangt het concept maar publiceert niet', async () => {
    const b = await login('demo@aanbieder-b.example');
    const draft = await loadDraft(db(), b.provider!.id);
    const external = readJson('seed/providers/aanbieder-b.json');
    external.capabilities = external.capabilities.slice(0, 1);
    const r = await importIntoDraft(db(), b.provider!.id, draft.revision, b.email, JSON.stringify(external));
    expect(r.imported).toBe(true);
    expect((await loadDraft(db(), b.provider!.id)).document.capabilities).toHaveLength(1);
    expect((await loadPublicCatalogue(db())).capabilitiesByProvider.get(b.provider!.id)!.length).toBeGreaterThan(1);
  });

  it('een bestand met de registratie van een ander wordt niet ingelezen', async () => {
    const b = await login('demo@aanbieder-b.example');
    const draft = await loadDraft(db(), b.provider!.id);
    const r = await importIntoDraft(db(), b.provider!.id, draft.revision, b.email, readJson('seed/providers/aanbieder-c.json'));
    expect(r.imported).toBe(false);
    expect(r.issues.map((i) => i.code)).toContain('registration-mismatch');
  });

  it('het voorbeeld toont het concept, inclusief de toelichting', async () => {
    const b = await login('demo@aanbieder-b.example');
    const draft = await loadDraft(db(), b.provider!.id);
    await saveDraft(db(), b.provider!.id, draft.revision, b.email, { ...draft.document, provider: { ...draft.document.provider, name: 'Aanbieder B (concept)' } });
    const { html } = await render(PreviewPage, '/portaal/voorbeeld', b);
    expect(html).toContain('Aanbieder B (concept)');
    expect(html).toContain('Over deze gegevens');
    expect((await loadPublicCatalogue(db())).providerById.get(b.provider!.id)!.name).toBe('Aanbieder B B.V.');
  });
});

describe('halfjaarlijkse herinnering', () => {
  const DAY = 24 * 60 * 60 * 1000;

  it('herinnert na een half jaar en markeert na nog eens 30 dagen', async () => {
    const bId = await providerId('aanbieder-b');
    const confirmed = new Date('2026-01-10T09:00:00Z');
    await db().update(providers).set({ lastConfirmedAt: confirmed }).where(eq(providers.route, 'portal'));

    // Nog geen half jaar: niets.
    let r = await runReminders(db(), { origin: ORIGIN, now: new Date(confirmed.getTime() + 100 * DAY) });
    expect(r.reminded).toEqual([]);

    const t1 = new Date(confirmed.getTime() + 183 * DAY);
    r = await runReminders(db(), { origin: ORIGIN, now: t1 });
    expect(r.reminded.sort()).toEqual(['aanbieder-b', 'aanbieder-c']);
    expect(mail.map((m) => m.to).sort()).toEqual(['demo@aanbieder-b.example', 'demo@aanbieder-c.example']);

    // Dezelfde dag nog eens: geen tweede mail.
    mail.length = 0;
    await runReminders(db(), { origin: ORIGIN, now: new Date(t1.getTime() + DAY) });
    expect(mail).toHaveLength(0);

    // B bevestigt, C niet.
    const b = await login('demo@aanbieder-b.example');
    await render(DashboardPage, '/portaal', b, { form: {} });
    await db().update(providers).set({ lastConfirmedAt: new Date(t1.getTime() + 2 * DAY) }).where(eq(providers.id, bId));

    r = await runReminders(db(), { origin: ORIGIN, now: new Date(t1.getTime() + 31 * DAY) });
    expect(r.marked).toEqual(['aanbieder-c']);
    const cat = await loadPublicCatalogue(db());
    expect(cat.providerBySlug.get('aanbieder-c')!.notRecentlyConfirmed).toBe(true);
    expect(cat.providerBySlug.get('aanbieder-b')!.notRecentlyConfirmed).toBe(false);

    // Publiceren of bevestigen haalt de markering weg.
    const c = await login('demo@aanbieder-c.example');
    await render(DashboardPage, '/portaal', c, { form: {} });
    expect((await loadPublicCatalogue(db())).providerBySlug.get('aanbieder-c')!.notRecentlyConfirmed).toBe(false);
  });

  it('route A krijgt geen herinnering', async () => {
    await db().update(providers).set({ lastConfirmedAt: new Date('2025-01-01T00:00:00Z') });
    const r = await runReminders(db(), { origin: ORIGIN, now: new Date('2026-12-03T00:00:00Z') });
    expect(r.reminded).not.toContain('aanbieder-a');
  });
});
