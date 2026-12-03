/**
 * Toegankelijkheid (M4): axe-core op elk paginatype, openbaar en achter de login.
 * Draait in jsdom. Contrast meet axe daar niet (geen opmaak); dat is apart gecontroleerd in de
 * browser en in tests/unit/contrast.test.ts.
 */
import { createHash } from 'node:crypto';
import axe from 'axe-core';
import { JSDOM } from 'jsdom';
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/server/db/client';
import { sessions, users } from '../../src/server/db/schema';
import { loadSession, type SessionUser } from '../../src/server/auth';
import { captureMailForTests } from '../../src/server/mail';
import { freshDatabase } from '../helpers';

import HomePage from '../../src/pages/index.astro';
import ServicesPage from '../../src/pages/diensten/index.astro';
import ServicePage from '../../src/pages/diensten/[code].astro';
import ProvidersPage from '../../src/pages/aanbieders/index.astro';
import ProviderPage from '../../src/pages/aanbieders/[slug].astro';
import MatrixPage from '../../src/pages/matrix.astro';
import SearchPage from '../../src/pages/zoeken.astro';
import ContentPage from '../../src/pages/[page].astro';
import DevelopersPage from '../../src/pages/ontwikkelaars/index.astro';
import SpecPage from '../../src/pages/ontwikkelaars/specificatie.astro';
import ValidatorPage from '../../src/pages/ontwikkelaars/validator.astro';
import NotFoundPage from '../../src/pages/404.astro';
import LoginPage from '../../src/pages/portaal/inloggen/index.astro';
import DashboardPage from '../../src/pages/portaal/index.astro';
import ProfilePage from '../../src/pages/portaal/profiel.astro';
import OfferingPage from '../../src/pages/portaal/aanbod/index.astro';
import CapabilityPage from '../../src/pages/portaal/aanbod/[regel].astro';
import PreviewPage from '../../src/pages/portaal/voorbeeld/index.astro';
import PublishPage from '../../src/pages/portaal/publiceren.astro';
import FilePage from '../../src/pages/portaal/bestand/index.astro';
import SourcePage from '../../src/pages/portaal/bron.astro';
import ColleaguesPage from '../../src/pages/portaal/collegas.astro';
import PortalValidatorPage from '../../src/pages/portaal/validator.astro';
import AdminParticipantsPage from '../../src/pages/portaal/beheer/deelnemers/index.astro';
import AdminParticipantPage from '../../src/pages/portaal/beheer/deelnemers/[slug].astro';
import AdminSourcesPage from '../../src/pages/portaal/beheer/bronnen.astro';
import AdminReferencePage from '../../src/pages/portaal/beheer/referentiedata.astro';
import AdminLogPage from '../../src/pages/portaal/beheer/logboek.astro';

let database: Database;
let container: AstroContainer;
let providerUser: SessionUser;
let adminUser: SessionUser;

beforeAll(async () => {
  container = await AstroContainer.create();
  database = await freshDatabase();
  captureMailForTests();
  const login = async (email: string) => {
    const [u] = await database.db.select().from(users).where(eq(users.email, email));
    const id = `a11y-${email}`;
    await database.db.insert(sessions).values({ idHash: createHash('sha256').update(id).digest('hex'), userId: u!.id, expiresAt: new Date(Date.now() + 3600_000) });
    return (await loadSession(database.db, id))!;
  };
  providerUser = await login('demo@aanbieder-b.example');
  adminUser = await login('beheer@dssp-demo.example');
});
afterAll(async () => {
  await database.close();
});

type Who = 'public' | 'provider' | 'admin';
const PAGES: [string, any, string, Record<string, string>, Who][] = [
  ['home', HomePage, '/', {}, 'public'],
  ['diensten', ServicesPage, '/diensten', {}, 'public'],
  ['dienst met vergelijkingstabel', ServicePage, '/diensten/P17', { code: 'P17' }, 'public'],
  ['dienst gefilterd', ServicePage, '/diensten/P17?delivery=Fully+managed+SaaS&sort=maturity', { code: 'P17' }, 'public'],
  ['aanbieders', ProvidersPage, '/aanbieders', {}, 'public'],
  ['aanbieder', ProviderPage, '/aanbieders/aanbieder-a', { slug: 'aanbieder-a' }, 'public'],
  ['matrix', MatrixPage, '/matrix', {}, 'public'],
  ['zoeken', SearchPage, '/zoeken?q=connector', {}, 'public'],
  ['zoeken zonder resultaat', SearchPage, '/zoeken?q=zzzz', {}, 'public'],
  ['contentpagina', ContentPage, '/over', { page: 'over' }, 'public'],
  ['mou', ContentPage, '/mou', { page: 'mou' }, 'public'],
  ['ontwikkelaars', DevelopersPage, '/ontwikkelaars', {}, 'public'],
  ['specificatie', SpecPage, '/ontwikkelaars/specificatie', {}, 'public'],
  ['validator', ValidatorPage, '/ontwikkelaars/validator', {}, 'public'],
  ['404', NotFoundPage, '/bestaat-niet', {}, 'public'],
  ['inloggen', LoginPage, '/portaal/inloggen', {}, 'public'],
  ['portaal: overzicht', DashboardPage, '/portaal', {}, 'provider'],
  ['portaal: profiel', ProfilePage, '/portaal/profiel', {}, 'provider'],
  ['portaal: aanbod', OfferingPage, '/portaal/aanbod', {}, 'provider'],
  ['portaal: regel toevoegen', CapabilityPage, '/portaal/aanbod/nieuw', { regel: 'nieuw' }, 'provider'],
  ['portaal: regel wijzigen', CapabilityPage, '/portaal/aanbod/1', { regel: '1' }, 'provider'],
  ['portaal: voorbeeld', PreviewPage, '/portaal/voorbeeld', {}, 'provider'],
  ['portaal: publiceren', PublishPage, '/portaal/publiceren', {}, 'provider'],
  ['portaal: bestand', FilePage, '/portaal/bestand', {}, 'provider'],
  ['portaal: bron', SourcePage, '/portaal/bron', {}, 'provider'],
  ['portaal: collega\'s', ColleaguesPage, '/portaal/collegas', {}, 'provider'],
  ['portaal: validator', PortalValidatorPage, '/portaal/validator', {}, 'provider'],
  ['beheer: overzicht', DashboardPage, '/portaal', {}, 'admin'],
  ['beheer: deelnemers', AdminParticipantsPage, '/portaal/beheer/deelnemers', {}, 'admin'],
  ['beheer: deelnemer', AdminParticipantPage, '/portaal/beheer/deelnemers/aanbieder-a', { slug: 'aanbieder-a' }, 'admin'],
  ['beheer: deelnemer, beëindigen bevestigen', AdminParticipantPage, '/portaal/beheer/deelnemers/aanbieder-a?beeindigen', { slug: 'aanbieder-a' }, 'admin'],
  ['beheer: bronnen', AdminSourcesPage, '/portaal/beheer/bronnen', {}, 'admin'],
  ['beheer: referentiedata', AdminReferencePage, '/portaal/beheer/referentiedata', {}, 'admin'],
  ['beheer: logboek', AdminLogPage, '/portaal/beheer/logboek', {}, 'admin'],
];

async function audit(html: string) {
  const dom = new JSDOM(html, { url: 'http://localhost/', runScripts: 'outside-only', pretendToBeVisual: true });
  dom.window.eval(axe.source);
  const res = await (dom.window as unknown as { axe: typeof axe }).axe.run(dom.window.document, {
    runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] },
    // Contrast kan jsdom niet meten (geen opmaak).
    rules: { 'color-contrast': { enabled: false } },
    resultTypes: ['violations'],
  });
  dom.window.close();
  return res.violations.map((v) => `${v.id} (${v.impact}): ${v.help}\n    ${v.nodes.slice(0, 3).map((n) => n.html.slice(0, 160)).join('\n    ')}`);
}

describe('axe-core: geen overtredingen op elk paginatype', () => {
  for (const [name, component, path, params, who] of PAGES) {
    it(name, async () => {
      const user = who === 'provider' ? providerUser : who === 'admin' ? adminUser : null;
      const res = await container.renderToResponse(component, { request: new Request(`http://localhost${path}`), params, locals: { user } });
      expect(res.status, `${path} status`).toBeLessThan(400 + (name === '404' ? 5 : 0));
      const html = await res.text();
      expect(html).toContain('<html lang="nl"');
      expect(await audit(html)).toEqual([]);
    });
  }

  it('ook met foutmeldingen in een formulier', async () => {
    const body = new FormData();
    body.append('serviceCode', 'P17');
    body.append('maturity', '');
    const res = await container.renderToResponse(CapabilityPage, { request: new Request('http://localhost/portaal/aanbod/nieuw', { method: 'POST', body }), params: { regel: 'nieuw' }, locals: { user: providerUser } });
    expect(await audit(await res.text())).toEqual([]);
  });
});
