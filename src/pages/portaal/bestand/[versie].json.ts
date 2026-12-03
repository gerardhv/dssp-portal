import type { APIRoute } from 'astro';
import { getDb } from '../../../server/db/client';
import { SCHEMA_PATH } from '../../../domain/offering/enums';
import { latestVersion, loadDraft } from '../../../server/services/draft';
import { publicOrigin } from '../../../server/portal';

/** Download van het eigen bestand: de gepubliceerde versie of het concept. Alleen de eigen aanbieder. */
export const GET: APIRoute = async ({ params, locals, request }) => {
  const p = locals.user?.provider;
  if (!p) return new Response('Not found', { status: 404 });
  const db = await getDb();
  let doc: unknown;
  if (params.versie === 'gepubliceerd') doc = (await latestVersion(db, p.id))?.document;
  else if (params.versie === 'concept' && p.status === 'active' && p.route === 'portal') doc = (await loadDraft(db, p.id)).document;
  if (!doc) return new Response('Not found', { status: 404 });
  const body = JSON.stringify({ $schema: `${publicOrigin(request)}${SCHEMA_PATH}`, ...(doc as object) }, null, 2);
  return new Response(body, {
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="${p.slug}-${params.versie}.json"`,
      'Cache-Control': 'private, no-store',
    },
  });
};
