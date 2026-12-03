/**
 * Beheerdeel (M4): deelnemers, zichtbaarheid, beëindigen, gebruikers, referentiedata en logboek.
 */
import { createHash } from 'node:crypto';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { eq } from 'drizzle-orm';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Database } from '../../src/server/db/client';
import { auditLog, providers, services, sessions, standards, users } from '../../src/server/db/schema';
import { loadSession, type SessionUser } from '../../src/server/auth';
import { captureMailForTests, type MailMessage } from '../../src/server/mail';
import { loadPublicCatalogue } from '../../src/server/catalogue';
import { AdminError, registerParticipant, slugFromName } from '../../src/server/services/participants';
import { addStandard, candidateStandards, withdrawStandard } from '../../src/server/services/standards';
import { importServiceModel } from '../../src/server/services/model-import';
import { clone, freshDatabase, readJson } from '../helpers';
import ParticipantsPage from '../../src/pages/portaal/beheer/deelnemers/index.astro';
import ParticipantPage from '../../src/pages/portaal/beheer/deelnemers/[slug].astro';
import ReferencePage from '../../src/pages/portaal/beheer/referentiedata.astro';
import LogPage from '../../src/pages/portaal/beheer/logboek.astro';
import SourcesPage from '../../src/pages/portaal/beheer/bronnen.astro';

const ORIGIN = 'http://localhost';
let database: Database;
let container: AstroContainer;
let mail: MailMessage[];
const db = () => database.db;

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

async function sessionFor(email: string): Promise<SessionUser> {
  const [u] = await db().select().from(users).where(eq(users.email, email));
  const id = `test-${email}-${Math.random()}`;
  await db().insert(sessions).values({ idHash: createHash('sha256').update(id).digest('hex'), userId: u!.id, expiresAt: new Date(Date.now() + 3600_000) });
  return (await loadSession(db(), id))!;
}
async function render(component: any, path: string, user: SessionUser, opts: { form?: Record<string, string | File>; params?: Record<string, string> } = {}) {
  let init: RequestInit | undefined;
  if (opts.form) {
    const body = new FormData();
    for (const [k, v] of Object.entries(opts.form)) body.append(k, v);
    init = { method: 'POST', body };
  }
  const res = await container.renderToResponse(component, { request: new Request(`${ORIGIN}${path}`, init), params: opts.params ?? {}, locals: { user } });
  return { status: res.status, location: res.headers.get('location'), html: await res.text() };
}
const admin = () => sessionFor('beheer@dssp-demo.example');
async function provider(slug: string) {
  const [p] = await db().select().from(providers).where(eq(providers.slug, slug));
  return p;
}
const validInput = { name: 'Nieuwe Organisatie B.V.', registrationId: '0106:12345678', website: 'https://www.nieuwe-organisatie.example', mouVersion: '1.0' };

describe('alleen voor beheerders', () => {
  it('geeft een aanbieder 404 op elke beheerpagina', async () => {
    const u = await sessionFor('demo@aanbieder-b.example');
    for (const [c, path, params] of [
      [ParticipantsPage, '/portaal/beheer/deelnemers', {}],
      [ParticipantPage, '/portaal/beheer/deelnemers/aanbieder-b', { slug: 'aanbieder-b' }],
      [ReferencePage, '/portaal/beheer/referentiedata', {}],
      [LogPage, '/portaal/beheer/logboek', {}],
      [SourcesPage, '/portaal/beheer/bronnen', {}],
    ] as const) {
      expect((await render(c, path, u, { params })).status, path).toBe(404);
      expect((await render(c, path, u, { params, form: { _action: 'terminate' } })).status, `POST ${path}`).toBe(404);
    }
    expect((await provider('aanbieder-b'))!.status).toBe('active');
  });
});

describe('deelnemer registreren', () => {
  it('maakt een slug zonder rechtsvorm', () => {
    expect(slugFromName('Nieuwe Organisatie B.V.')).toBe('nieuwe-organisatie');
    expect(slugFromName('Ça va BV')).toBe('ca-va');
  });

  it('controleert registratie, schema, website en dubbelingen', async () => {
    const bad = async (patch: Partial<typeof validInput & { slug: string }>) => registerParticipant(db(), { ...validInput, ...patch }, 'test');
    await expect(bad({ registrationId: '12345678' })).rejects.toThrow(/vorm/);
    await expect(bad({ registrationId: '9999:123' })).rejects.toThrow(/Onbekende ICD/);
    await expect(bad({ registrationId: '0106:123' })).rejects.toThrow(/past niet bij KvK/);
    await expect(bad({ website: 'http://www.x.example' })).rejects.toThrow(/https/);
    await expect(bad({ registrationId: '0106:00000001' })).rejects.toThrow(/Aanbieder A/);
    await expect(bad({ slug: 'aanbieder-a' })).rejects.toThrow(/slug/);
    await expect(bad({ slug: 'Niet Goed' })).rejects.toBeInstanceOf(AdminError);
  });

  it('registreert via de pagina, legt het domein vast en schrijft het logboek', async () => {
    const r = await render(ParticipantsPage, '/portaal/beheer/deelnemers', await admin(), { form: { _action: 'register', ...validInput, registeredAt: '2026-12-03', slug: '' } });
    expect(r.status).toBe(303);
    expect(r.location).toBe('/portaal/beheer/deelnemers/nieuwe-organisatie?melding=geregistreerd');
    const p = await provider('nieuwe-organisatie');
    expect(p).toMatchObject({ registeredDomain: 'nieuwe-organisatie.example', route: 'portal', status: 'active', registrationIdentifier: '12345678' });
    const [log] = await db().select().from(auditLog).where(eq(auditLog.action, 'participant.register'));
    expect(log).toMatchObject({ actor: 'beheer@dssp-demo.example', target: p!.id });
  });

  it('toont een fout op de pagina en behoudt de invoer', async () => {
    const r = await render(ParticipantsPage, '/portaal/beheer/deelnemers', await admin(), { form: { _action: 'register', ...validInput, registrationId: '0106:00000002' } });
    expect(r.status).toBe(200);
    expect(r.html).toContain('hoort al bij Aanbieder B B.V.');
    expect(r.html).toContain('value="Nieuwe Organisatie B.V."');
  });

  it('nodigt de eerste gebruiker en een beheerder uit', async () => {
    const a = await admin();
    await registerParticipant(db(), validInput, 'test');
    const r = await render(ParticipantPage, '/portaal/beheer/deelnemers/nieuwe-organisatie', a, { params: { slug: 'nieuwe-organisatie' }, form: { _action: 'invite', email: 'Eerste@Nieuwe-Organisatie.example' } });
    expect(r.status).toBe(303);
    const [u] = await db().select().from(users).where(eq(users.email, 'eerste@nieuwe-organisatie.example'));
    expect(u).toMatchObject({ role: 'provider', providerId: (await provider('nieuwe-organisatie'))!.id, invitedBy: 'beheer@dssp-demo.example' });
    expect(mail.map((m) => m.to)).toContain('eerste@nieuwe-organisatie.example');

    await render(ParticipantsPage, '/portaal/beheer/deelnemers', a, { form: { _action: 'invite-admin', email: 'tweede-beheerder@dssp-demo.example' } });
    const [b] = await db().select().from(users).where(eq(users.email, 'tweede-beheerder@dssp-demo.example'));
    expect(b).toMatchObject({ role: 'admin', providerId: null });
  });

  it('weigert een gebruiker van een andere aanbieder uit te nodigen of in te trekken via deze pagina', async () => {
    const a = await admin();
    const r = await render(ParticipantPage, '/portaal/beheer/deelnemers/aanbieder-b', a, { params: { slug: 'aanbieder-b' }, form: { _action: 'invite', email: 'demo@aanbieder-a.example' } });
    expect(r.html).toContain('kan niet worden uitgenodigd');
    const [ua] = await db().select().from(users).where(eq(users.email, 'demo@aanbieder-a.example'));
    const d = await render(ParticipantPage, '/portaal/beheer/deelnemers/aanbieder-b', a, { params: { slug: 'aanbieder-b' }, form: { _action: 'disable', user: ua!.id } });
    expect(d.html).toContain('Onbekende gebruiker');
    const [still] = await db().select().from(users).where(eq(users.id, ua!.id));
    expect(still!.disabledAt).toBeNull();
  });

  it('trekt de toegang in en beëindigt de sessies van die gebruiker', async () => {
    const a = await admin();
    const victim = await sessionFor('demo@aanbieder-b.example');
    const r = await render(ParticipantPage, '/portaal/beheer/deelnemers/aanbieder-b', a, { params: { slug: 'aanbieder-b' }, form: { _action: 'disable', user: victim.id } });
    expect(r.status).toBe(303);
    expect(await db().select().from(sessions).where(eq(sessions.userId, victim.id))).toHaveLength(0);
  });
});

describe('verbergen en beëindigen', () => {
  it('verbergen vraagt een reden, haalt het profiel uit de openbare uitvoer en kan worden teruggedraaid', async () => {
    const a = await admin();
    const path = '/portaal/beheer/deelnemers/aanbieder-c';
    const params = { slug: 'aanbieder-c' };
    const empty = await render(ParticipantPage, path, a, { params, form: { _action: 'hide', reason: '  ' } });
    expect(empty.html).toContain('Een reden is verplicht');
    expect((await render(ParticipantPage, path, a, { params, form: { _action: 'hide', reason: 'Klacht in onderzoek' } })).status).toBe(303);
    expect((await loadPublicCatalogue(db())).providers.map((p) => p.slug)).not.toContain('aanbieder-c');
    const page = await render(ParticipantPage, path, a, { params });
    expect(page.html).toContain('Klacht in onderzoek');
    await render(ParticipantPage, path, a, { params, form: { _action: 'unhide' } });
    expect((await loadPublicCatalogue(db())).providers.map((p) => p.slug)).toContain('aanbieder-c');
  });

  it('beëindigen vraagt eerst bevestiging en haalt de deelnemer overal weg', async () => {
    const a = await admin();
    const path = '/portaal/beheer/deelnemers/aanbieder-b';
    const params = { slug: 'aanbieder-b' };
    const before = await render(ParticipantPage, path, a, { params });
    expect(before.html).toContain('Deelname beëindigen…');
    expect(before.html).not.toContain('Ja, beëindig');
    const confirm = await render(ParticipantPage, `${path}?beeindigen`, a, { params });
    expect(confirm.html).toContain('Ja, beëindig de deelname van Aanbieder B B.V.');
    expect((await render(ParticipantPage, path, a, { params, form: { _action: 'terminate', reason: 'MoU opgezegd' } })).status).toBe(303);
    expect((await provider('aanbieder-b'))!.status).toBe('terminated');
    expect((await loadPublicCatalogue(db())).providers.map((p) => p.slug)).not.toContain('aanbieder-b');
    const after = await render(ParticipantPage, path, a, { params });
    expect(after.html).toContain('Deze deelname is beëindigd.');
    expect(after.html).not.toContain('Gebruiker uitnodigen');
  });

  it('heeft geen knop of formulier om inhoud van een aanbieder te bewerken', async () => {
    const html = (await render(ParticipantPage, '/portaal/beheer/deelnemers/aanbieder-b', await admin(), { params: { slug: 'aanbieder-b' } })).html;
    const actions = [...html.matchAll(/name="_action" value="([^"]+)"/g)].map((m) => m[1]);
    expect(new Set(actions)).toEqual(new Set(['disable', 'invite', 'hide']));
    expect(html).not.toMatch(/name="(description|capabilities|productName)"/);
  });

  it('geeft 404 voor een onbekende deelnemer', async () => {
    expect((await render(ParticipantPage, '/portaal/beheer/deelnemers/bestaat-niet', await admin(), { params: { slug: 'bestaat-niet' } })).status).toBe(404);
  });
});

describe('referentiedata', () => {
  const model = () => clone(readJson('data/data-space-services.json'));

  it('laat eerst het verschil zien en voert pas na bevestiging door', async () => {
    const a = await admin();
    const m = model();
    const first = m.services[0];
    const oldName = first.name;
    first.name = `${oldName} (nieuw)`;
    const gone = m.services.pop();
    const file = new File([JSON.stringify(m)], 'model.json', { type: 'application/json' });
    const dry = await render(ReferencePage, '/portaal/beheer/referentiedata', a, { form: { _action: 'dryrun', file } });
    expect(dry.status).toBe(200);
    expect(dry.html).toContain('Wat verandert er');
    expect(dry.html).toContain(`${oldName} (nieuw)`);
    expect(dry.html).toContain(gone.code);
    const [unchanged] = await db().select().from(services).where(eq(services.code, first.code));
    expect(unchanged!.name).toBe(oldName);

    const doc = /<textarea name="document"[^>]*>([\s\S]*?)<\/textarea>/.exec(dry.html)![1]!.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    const applied = await render(ReferencePage, '/portaal/beheer/referentiedata', a, { form: { _action: 'apply', document: doc } });
    expect(applied.status).toBe(303);
    const [renamed] = await db().select().from(services).where(eq(services.code, first.code));
    expect(renamed!.name).toBe(`${oldName} (nieuw)`);
    const [withdrawn] = await db().select().from(services).where(eq(services.code, gone.code));
    expect(withdrawn!.status).toBe('withdrawn');
    const logs = await db().select().from(auditLog).where(eq(auditLog.action, 'model.import'));
    expect(logs.map((l) => l.actor)).toContain('beheer@dssp-demo.example');
  });

  it('meldt een ongeldig bestand zonder iets te wijzigen', async () => {
    const r = await render(ReferencePage, '/portaal/beheer/referentiedata', await admin(), { form: { _action: 'dryrun', file: new File(['{"geen": "model"}'], 'x.json') } });
    expect(r.html).toContain('Het bestand kon niet worden gelezen');
  });

  it('toont kandidaat-standaarden en maakt ze na toevoegen direct openbaar herkend', async () => {
    const aId = (await provider('aanbieder-a'))!.id;
    const cands = await candidateStandards(db());
    const cand = cands.find((c) => c.name === 'Voorbeeldprotocol X');
    expect(cand).toMatchObject({ providers: 1, providerNames: ['Aanbieder A B.V.'] });
    const page = await render(ReferencePage, '/portaal/beheer/referentiedata', await admin());
    expect(page.html).toContain('Voorbeeldprotocol X');

    const type = (await db().select().from(standards))[0]!.type;
    await render(ReferencePage, '/portaal/beheer/referentiedata', await admin(), { form: { _action: 'add-standard', name: 'Voorbeeldprotocol X', type } });
    expect((await candidateStandards(db())).map((c) => c.name)).not.toContain('Voorbeeldprotocol X');
    const cat = await loadPublicCatalogue(db());
    const a = cat.capabilities.filter((c) => c.providerId === aId);
    expect(a.some((c) => c.standards.includes('Voorbeeldprotocol X'))).toBe(true);
  });

  it('een nieuwe modelimport trekt door de beheerder toegevoegde standaarden niet in', async () => {
    const type = (await db().select().from(standards))[0]!.type;
    await addStandard(db(), { name: 'Eigen standaard', type }, 'test');
    const res = await importServiceModel(db(), model(), { importedBy: 'test' });
    expect(res.diff!.standardsWithdrawn).not.toContain('Eigen standaard');
    const [s] = await db().select().from(standards).where(eq(standards.name, 'Eigen standaard'));
    expect(s).toMatchObject({ status: 'active', origin: 'admin' });
    await withdrawStandard(db(), 'Eigen standaard', 'test');
    const modelStd = (await db().select().from(standards).where(eq(standards.origin, 'model')))[0]!;
    await expect(withdrawStandard(db(), modelStd.name, 'test')).rejects.toThrow(/services model/);
    await expect(addStandard(db(), { name: modelStd.name, type }, 'test')).rejects.toThrow(/al op de lijst/);
  });
});

describe('logboek', () => {
  it('toont acties met de naam van de deelnemer en filtert op actie', async () => {
    const a = await admin();
    const b = await provider('aanbieder-b');
    await render(ParticipantPage, '/portaal/beheer/deelnemers/aanbieder-b', a, { params: { slug: 'aanbieder-b' }, form: { _action: 'hide', reason: 'Testreden' } });
    const all = await render(LogPage, '/portaal/beheer/logboek', a);
    expect(all.html).toContain('participant.hide');
    expect(all.html).toContain('Aanbieder B B.V.');
    const filtered = await render(LogPage, '/portaal/beheer/logboek?actie=participant.hide', a);
    expect(filtered.html).toContain('Testreden');
    const none = await render(LogPage, '/portaal/beheer/logboek?actie=bestaat.niet', a);
    expect(none.html).toContain('Geen regels gevonden.');
    const search = await render(LogPage, `/portaal/beheer/logboek?q=${encodeURIComponent('100%_')}`, a);
    expect(search.status).toBe(200);
    expect(b).toBeDefined();
  });
});
