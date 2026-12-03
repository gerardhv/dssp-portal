/**
 * Integratietests over de echte pagina's en endpoints (Astro Container API) met een
 * PGlite-database in het geheugen, gevuld met de seed-data.
 */
import { experimental_AstroContainer as AstroContainer } from 'astro/container';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Database } from '../../src/server/db/client';
import { providers } from '../../src/server/db/schema';
import { hideParticipant, terminateParticipant, unhideParticipant } from '../../src/server/services/participants';
import { loadPublicCatalogue } from '../../src/server/catalogue';
import { freshDatabase } from '../helpers';

import HomePage from '../../src/pages/index.astro';
import ServicesPage from '../../src/pages/diensten/index.astro';
import ServicePage from '../../src/pages/diensten/[code].astro';
import ProvidersPage from '../../src/pages/aanbieders/index.astro';
import ProviderPage from '../../src/pages/aanbieders/[slug].astro';
import MatrixPage from '../../src/pages/matrix.astro';
import SearchPage from '../../src/pages/zoeken.astro';
import * as catalogueJson from '../../src/pages/catalogue.json';
import * as servicesJson from '../../src/pages/services.json';
import * as offeringJson from '../../src/pages/providers/[slug]/offering.json';
import * as logos from '../../src/pages/logos/[file]';

const BASE = 'http://localhost';
let database: Database;
let container: AstroContainer;

async function page(component: any, path: string, params: Record<string, string> = {}) {
  const request = new Request(`${BASE}${path}`);
  const res = await container.renderToResponse(component, { request, params });
  return { status: res.status, html: await res.text(), headers: res.headers };
}

async function endpoint(mod: { GET: any }, path: string, params: Record<string, string> = {}) {
  const request = new Request(`${BASE}${path}`);
  const res: Response = await mod.GET({ request, params, site: new URL(BASE), url: new URL(request.url) });
  const text = await res.text();
  return { status: res.status, headers: res.headers, text, json: text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : undefined };
}

async function idOf(slug: string) {
  const [row] = await database.db.select({ id: providers.id }).from(providers).where(eq(providers.slug, slug));
  return row!.id;
}

/** Alle openbare uitvoer waarin een aanbieder kan voorkomen. */
async function allPublicOutput(): Promise<Record<string, string>> {
  return {
    home: (await page(HomePage, '/')).html,
    diensten: (await page(ServicesPage, '/diensten')).html,
    'diensten/F1': (await page(ServicePage, '/diensten/F1', { code: 'F1' })).html,
    'diensten/P8': (await page(ServicePage, '/diensten/P8', { code: 'P8' })).html,
    aanbieders: (await page(ProvidersPage, '/aanbieders')).html,
    matrix: (await page(MatrixPage, '/matrix')).html,
    'zoeken?q=aanbieder': (await page(SearchPage, '/zoeken?q=aanbieder')).html,
    'zoeken?q=credentials': (await page(SearchPage, '/zoeken?q=credentials')).html,
    'catalogue.json': (await endpoint(catalogueJson, '/catalogue.json')).text,
  };
}

beforeAll(async () => {
  container = await AstroContainer.create();
});

beforeEach(async () => {
  database = await freshDatabase();
});

afterAll(async () => {
  await database?.close();
});

describe('seed-data zichtbaar in de catalogus', () => {
  it('toont alle drie de aanbieders in alle openbare uitvoer waar ze horen', async () => {
    const out = await allPublicOutput();
    for (const name of ['Aanbieder A B.V.', 'Aanbieder B B.V.', 'Aanbieder C BV']) {
      expect(out.aanbieders).toContain(name);
      expect(out.matrix).toContain(name);
      expect(out['catalogue.json']).toContain(name);
    }
    expect(out['diensten/P8']).toContain('Aanbieder B B.V.');
  });

  it('publiceert een niet-herkende standaard niet', async () => {
    const out = await allPublicOutput();
    expect(out['catalogue.json']).not.toContain('Voorbeeldprotocol X');
    expect((await page(ProviderPage, '/aanbieders/aanbieder-a', { slug: 'aanbieder-a' })).html).not.toContain('Voorbeeldprotocol X');
  });
});

describe('een beëindigde deelnemer verdwijnt uit alle uitvoer', () => {
  beforeEach(async () => {
    await terminateParticipant(database.db, await idOf('aanbieder-b'), 'test', 'MoU opgezegd');
  });

  it('niet meer in pagina’s, matrix, zoeken en catalogue.json', async () => {
    const out = await allPublicOutput();
    for (const [where, content] of Object.entries(out)) {
      expect(content, where).not.toContain('Aanbieder B B.V.');
      expect(content, where).not.toContain('aanbieder-b');
    }
    // De andere aanbieders blijven staan.
    expect(out.aanbieders).toContain('Aanbieder A B.V.');
    expect(out.aanbieders).toContain('Aanbieder C BV');
  });

  it('profielpagina wordt niet meer gerenderd', async () => {
    // De 404-status zelf (Astro.rewrite) wordt getest tegen de echte server in tests/smoke.
    const html = await page(ProviderPage, '/aanbieders/aanbieder-b', { slug: 'aanbieder-b' }).then((r) => r.html, () => '');
    expect(html).not.toContain('Aanbieder B B.V.');
  });

  it('offering.json geeft 410 Gone en het logo is weg', async () => {
    expect((await endpoint(offeringJson, '/providers/aanbieder-b/offering.json', { slug: 'aanbieder-b' })).status).toBe(410);
    expect((await endpoint(logos, '/logos/aanbieder-b-1.webp', { file: 'aanbieder-b-1.webp' })).status).toBe(404);
  });

  it('telt niet meer mee in het aantal aanbieders per dienst', async () => {
    const cat = await loadPublicCatalogue(database.db);
    expect(cat.providers.map((p) => p.slug)).toEqual(['aanbieder-a', 'aanbieder-c']);
    expect(cat.capabilitiesByService.get('F1') ?? []).toHaveLength(0);
    expect(cat.capabilities.every((c) => cat.providerById.has(c.providerId))).toBe(true);
  });
});

describe('een tijdelijk verborgen profiel', () => {
  it('verdwijnt uit alle uitvoer en komt terug na opheffen', async () => {
    const id = await idOf('aanbieder-c');
    await hideParticipant(database.db, id, 'test', 'Onderzoek naar klacht');
    let out = await allPublicOutput();
    for (const [where, content] of Object.entries(out)) expect(content, where).not.toContain('Aanbieder C BV');
    expect((await endpoint(offeringJson, '/providers/aanbieder-c/offering.json', { slug: 'aanbieder-c' })).status).toBe(410);

    await unhideParticipant(database.db, id, 'test');
    out = await allPublicOutput();
    expect(out.aanbieders).toContain('Aanbieder C BV');
  });

  it('weigert verbergen zonder reden', async () => {
    await expect(hideParticipant(database.db, await idOf('aanbieder-c'), 'test', '  ')).rejects.toThrow();
  });
});

describe('neutraliteit', () => {
  it('lijsten staan standaard op alfabet, ongeacht de volgorde van registratie', async () => {
    // Registratievolgorde omdraaien: C eerst gewijzigd, A laatst.
    await database.db.update(providers).set({ name: 'Zeta Aanbieder B.V.' }).where(eq(providers.slug, 'aanbieder-a'));
    const cat = await loadPublicCatalogue(database.db);
    expect(cat.providers.map((p) => p.name)).toEqual(['Aanbieder B B.V.', 'Aanbieder C BV', 'Zeta Aanbieder B.V.']);

    const json = (await endpoint(catalogueJson, '/catalogue.json')).json;
    expect(json.providers.map((p: any) => p.offering.provider.name)).toEqual(['Aanbieder B B.V.', 'Aanbieder C BV', 'Zeta Aanbieder B.V.']);

    const html = (await page(ProvidersPage, '/aanbieders')).html;
    const order = ['Aanbieder B B.V.', 'Aanbieder C BV', 'Zeta Aanbieder B.V.'].map((n) => html.indexOf(n));
    expect(order).toEqual([...order].sort((a, b) => a - b));

    const matrix = (await page(MatrixPage, '/matrix')).html;
    const morder = ['Aanbieder B B.V.', 'Aanbieder C BV', 'Zeta Aanbieder B.V.'].map((n) => matrix.indexOf(n));
    expect(morder).toEqual([...morder].sort((a, b) => a - b));
  });

  it('vergelijkingstabel op een dienstpagina staat standaard op alfabet', async () => {
    const html = (await page(ServicePage, '/diensten/P8', { code: 'P8' })).html;
    const rows = [...html.matchAll(/data-provider="([^"]+)"/g)].map((m) => m[1]);
    expect(rows).toEqual([...rows].sort());
  });

  it('elke pagina met aanbod toont de toelichting', async () => {
    const pages = [
      await page(ServicesPage, '/diensten'),
      await page(ServicePage, '/diensten/P17', { code: 'P17' }),
      await page(ProvidersPage, '/aanbieders'),
      await page(ProviderPage, '/aanbieders/aanbieder-a', { slug: 'aanbieder-a' }),
      await page(MatrixPage, '/matrix'),
      await page(SearchPage, '/zoeken?q=connector'),
    ];
    for (const p of pages) {
      expect(p.html).toContain('data-testid="disclaimer"');
      expect(p.html).toContain('geen aanbeveling');
      expect(p.html).toContain('geen deelnemer zijn');
    }
  });

  it('elk profiel vermeldt laatste wijziging, bron en "aangeleverd door de aanbieder"', async () => {
    const a = (await page(ProviderPage, '/aanbieders/aanbieder-a', { slug: 'aanbieder-a' })).html;
    const b = (await page(ProviderPage, '/aanbieders/aanbieder-b', { slug: 'aanbieder-b' })).html;
    expect(a).toContain('eigen gepubliceerd bestand van de aanbieder');
    expect(b).toContain('registratie in de portal');
    for (const h of [a, b]) {
      expect(h).toContain('Laatst gewijzigd');
      expect(h).toContain('Gegevens aangeleverd door de aanbieder.');
    }
  });

  it('bevat geen rangorde-, aanbevelings- of prijselementen', async () => {
    const out = await allPublicOutput();
    for (const [where, content] of Object.entries(out)) {
      const text = content.replace(/geen aanbeveling|geen rangorde/gi, '');
      expect(text, where).not.toMatch(/aanbevolen|uitgelicht|featured|recommended|sterren|rating|score|€/i);
    }
  });

  it('pagina’s en endpoints zetten geen cookies', async () => {
    const responses = [
      await page(HomePage, '/'),
      await page(ProvidersPage, '/aanbieders'),
      await endpoint(catalogueJson, '/catalogue.json'),
    ];
    for (const r of responses) expect(r.headers.get('set-cookie')).toBeNull();
  });
});

describe('open endpoints', () => {
  it('catalogue.json en services.json: CORS open, licentie en ETag', async () => {
    for (const r of [await endpoint(catalogueJson, '/catalogue.json'), await endpoint(servicesJson, '/services.json')]) {
      expect(r.status).toBe(200);
      expect(r.headers.get('access-control-allow-origin')).toBe('*');
      expect(r.headers.get('link')).toContain('creativecommons.org/licenses/by/4.0');
      expect(r.headers.get('etag')).toBeTruthy();
      expect(r.json.license.id).toBe('CC-BY-4.0');
    }
  });

  it('services.json bevat het volledige model met 44 diensten', async () => {
    const r = await endpoint(servicesJson, '/services.json');
    expect(r.json.services).toHaveLength(44);
    expect(r.json.services.every((s: any) => s.status === 'active')).toBe(true);
  });

  it('het aanbod in catalogue.json is zelf weer een geldig v1-bestand', async () => {
    const { validateOffering } = await import('../../src/domain/offering/validate');
    const { loadValidationContext } = await import('../../src/server/services/offering');
    const ctx = await loadValidationContext(database.db);
    const json = (await endpoint(catalogueJson, '/catalogue.json')).json;
    for (const p of json.providers) {
      const r = validateOffering(p.offering, ctx);
      expect(r.issues.filter((i) => i.severity === 'error'), p.slug).toEqual([]);
    }
  });

  it('offering.json voor route B is geldig; route A verwijst naar de eigen bron', async () => {
    const b = await endpoint(offeringJson, '/providers/aanbieder-b/offering.json', { slug: 'aanbieder-b' });
    expect(b.status).toBe(200);
    expect(b.json.provider.registrationId).toBe('0106:00000002');
    const a = await endpoint(offeringJson, '/providers/aanbieder-a/offering.json', { slug: 'aanbieder-a' });
    expect(a.status).toBe(404);
    expect(a.json.sourceUrl).toMatch(/^https:\/\/www\.aanbieder-a\.example\//);
  });

  it('onbekende aanbieder geeft 404 op offering.json', async () => {
    expect((await endpoint(offeringJson, '/providers/bestaat-niet/offering.json', { slug: 'bestaat-niet' })).status).toBe(404);
  });
});
