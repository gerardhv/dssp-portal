import type { APIRoute } from 'astro';
import { getDb } from '../server/db/client';
import { loadPublicCatalogue, toOfferingDocument } from '../server/catalogue';
import { baseUrl } from '../lib/routes';
import { licenseBlock, openJson, openOptions } from '../lib/open-data';

/** Alle actieve, niet-verborgen deelnemers met hun aanbod, op alfabet. */
export const GET: APIRoute = async ({ request, site }) => {
  const cat = await loadPublicCatalogue(await getDb());
  const base = baseUrl(site, request);
  return openJson(request, {
    name: 'Data Sharing Solution Providers – dienstencatalogus',
    publisher: 'CoE-DSC',
    generated: new Date().toISOString(),
    license: licenseBlock,
    notice:
      'De catalogus is geen aanbeveling en bevat geen rangorde. Gegevens zijn door de aanbieders zelf aangeleverd. Afnemers zijn vrij om ook aanbieders te kiezen die geen deelnemer zijn.',
    offeringSchema: `${base}/schema/offering/v1.json`,
    services: `${base}/services.json`,
    modelVersion: cat.modelVersion ? { exported: cat.modelVersion.exported, importedAt: cat.modelVersion.importedAt.toISOString() } : null,
    providers: cat.providers.map((p) => ({
      slug: p.slug,
      profile: `${base}/aanbieders/${p.slug}`,
      registeredAt: p.registeredAt,
      mouVersion: p.mouVersion,
      source: p.route === 'file' ? 'self-published' : 'portal',
      sourceUrl: p.route === 'file' ? p.sourceUrl : `${base}/providers/${p.slug}/offering.json`,
      lastChanged: p.lastChangedAt?.toISOString() ?? null,
      lastConfirmed: p.lastConfirmedAt?.toISOString() ?? null,
      notRecentlyConfirmed: p.notRecentlyConfirmed,
      offering: toOfferingDocument(cat, p, base),
    })),
  });
};
export const OPTIONS: APIRoute = () => openOptions();
