import type { APIRoute } from 'astro';
import { eq } from 'drizzle-orm';
import { getDb } from '../../../server/db/client';
import { offeringDrafts, providers } from '../../../server/db/schema';
import { LOGO_MIME } from '../../../server/logos';

/** Logo voor het portaal: het nieuwe logo uit het concept, of anders het huidige. Alleen van de eigen aanbieder. */
export const GET: APIRoute = async ({ locals, url }) => {
  const providerId = locals.user?.provider?.id;
  if (!providerId) return new Response('Not found', { status: 404 });
  const db = await getDb();
  const [draft] = await db.select({ logo: offeringDrafts.logo, action: offeringDrafts.logoAction }).from(offeringDrafts).where(eq(offeringDrafts.providerId, providerId));
  let logo: Uint8Array | null = null;
  if (draft?.action === 'replace' && !url.searchParams.has('huidig')) logo = draft.logo;
  else {
    const [p] = await db.select({ logo: providers.logo }).from(providers).where(eq(providers.id, providerId));
    logo = p?.logo ?? null;
  }
  if (!logo) return new Response('Not found', { status: 404 });
  return new Response(logo as unknown as BodyInit, {
    headers: { 'Content-Type': LOGO_MIME, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' },
  });
};
