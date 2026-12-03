import type { APIRoute } from 'astro';
import { and, eq, isNull } from 'drizzle-orm';
import { getDb } from '../../server/db/client';
import { providers } from '../../server/db/schema';

/** Logo's komen altijd van het eigen domein: bezoekers raken nooit de server van een aanbieder. */
export const GET: APIRoute = async ({ params }) => {
  const m = /^([a-z0-9-]+)-[a-z0-9]+\.webp$/.exec(params.file ?? '');
  if (!m) return new Response('Not found', { status: 404 });
  const db = await getDb();
  const [row] = await db
    .select({ logo: providers.logo, mime: providers.logoMime })
    .from(providers)
    .where(and(eq(providers.slug, m[1]!), eq(providers.status, 'active'), isNull(providers.hiddenReason)));
  if (!row?.logo || !row.mime) return new Response('Not found', { status: 404 });
  return new Response(row.logo as unknown as BodyInit, {
    headers: {
      'Content-Type': row.mime,
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
    },
  });
};
