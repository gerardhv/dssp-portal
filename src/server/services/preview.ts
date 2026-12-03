import { eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { providers, registrationSchemes } from '../db/schema';
import { displayRegistration, formatRegistrationId } from '../../domain/registration';
import type { PublicCapability, PublicCatalogue, PublicProvider } from '../catalogue';
import type { Draft } from './draft';
import { portalRoutes } from '../portal';

/**
 * Bouwt uit het concept hetzelfde leesmodel als de openbare pagina gebruikt. Vervallen diensten en
 * niet-herkende standaarden vallen er dus net zo uit als na publiceren.
 */
export async function draftPreview(db: Db, cat: PublicCatalogue, providerId: string, draft: Draft, now = new Date()) {
  const [p] = await db.select().from(providers).where(eq(providers.id, providerId));
  if (!p) throw new Error('Onbekende aanbieder');
  const schemes = new Map((await db.select().from(registrationSchemes)).map((s) => [s.icd, s]));
  const doc = draft.document;
  const hasLogo = draft.logoAction === 'replace' || (draft.logoAction === 'keep' && !!p.logoMime);
  // Altijd via het portaal, zodat ook een verborgen profiel of een nieuw logo te zien is.
  const logoPath = hasLogo ? `${portalRoutes.preview}/logo.webp?r=${draft.revision}` : null;

  const provider: PublicProvider = {
    id: p.id,
    slug: p.slug,
    name: doc.provider.name,
    registrationId: formatRegistrationId(p.registrationIcd, p.registrationIdentifier),
    registrationLabel: displayRegistration(p.registrationIcd, p.registrationIdentifier, schemes),
    website: doc.provider.website,
    description: doc.provider.description ?? null,
    logoPath,
    roles: doc.provider.roles,
    contact: doc.provider.contact,
    mouVersion: p.mouVersion,
    registeredAt: p.registeredAt,
    route: 'portal',
    sourceUrl: null,
    lastChangedAt: now,
    lastConfirmedAt: now,
    notRecentlyConfirmed: false,
  };
  const active = new Set(cat.standards.map((s) => s.name));
  const caps: PublicCapability[] = doc.capabilities
    .map((c, i) => ({
      id: -1 - i,
      providerId: p.id,
      serviceCode: c.serviceCode,
      position: i,
      deliveryModel: c.deliveryModel,
      environmentSuitability: c.environmentSuitability,
      standards: (c.supportedStandards ?? []).filter((s) => active.has(s)),
      maturity: c.maturity,
      serviceLevelIndication: c.serviceLevelIndication ?? null,
      description: c.description ?? null,
      productName: c.product?.name ?? null,
      productUrl: c.product?.url ?? null,
    }))
    .filter((c) => cat.serviceByCode.has(c.serviceCode));
  return { provider, caps };
}
