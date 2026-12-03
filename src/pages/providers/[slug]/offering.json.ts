import type { APIRoute } from 'astro';
import { eq } from 'drizzle-orm';
import { getDb } from '../../../server/db/client';
import { providers } from '../../../server/db/schema';
import { loadPublicCatalogue, toOfferingDocument } from '../../../server/catalogue';
import { baseUrl } from '../../../lib/routes';
import { openJson, openOptions } from '../../../lib/open-data';

/**
 * Route B: het bestand dat de portal namens de aanbieder publiceert.
 * Beëindigd of verborgen: 410 Gone. Route A: de aanbieder publiceert zelf; verwijzing naar die bron.
 */
export const GET: APIRoute = async ({ params, request, site }) => {
  const db = await getDb();
  const slug = params.slug ?? '';
  const cat = await loadPublicCatalogue(db);
  const p = cat.providerBySlug.get(slug);
  if (!p) {
    const [known] = await db.select({ id: providers.id }).from(providers).where(eq(providers.slug, slug));
    return openJson(request, { error: known ? 'Deze aanbieder staat niet (meer) in de catalogus.' : 'Onbekende aanbieder.' }, { status: known ? 410 : 404, maxAge: 60 });
  }
  if (p.route === 'file') {
    return openJson(request, { error: 'Deze aanbieder publiceert zelf.', sourceUrl: p.sourceUrl }, { status: 404, maxAge: 300 });
  }
  return openJson(request, toOfferingDocument(cat, p, baseUrl(site, request)));
};
export const OPTIONS: APIRoute = () => openOptions();
