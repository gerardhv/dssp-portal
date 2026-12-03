import { createHash } from 'node:crypto';
import { desc, eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { capabilities, offeringVersions, providers, registrationSchemes, services, standards } from '../db/schema';
import { validateOffering } from '../../domain/offering/validate';
import type { OfferingDocument, ValidationContext, ValidationResult } from '../../domain/offering/types';
import { formatRegistrationId } from '../../domain/registration';

export async function loadValidationContext(db: Db, expectedRegistrationId?: string): Promise<ValidationContext> {
  const [svc, std, schemes] = await Promise.all([
    db.select({ code: services.code, name: services.name, status: services.status }).from(services),
    db.select({ name: standards.name }).from(standards).where(eq(standards.status, 'active')),
    db.select().from(registrationSchemes),
  ]);
  return {
    services: new Map(svc.map((s) => [s.code, { name: s.name, status: s.status }])),
    standards: new Set(std.map((s) => s.name)),
    schemes: new Map(schemes.map((s) => [s.icd, { label: s.label, pattern: s.pattern }])),
    ...(expectedRegistrationId ? { expectedRegistrationId } : {}),
  };
}

export function hashDocument(doc: OfferingDocument): string {
  return createHash('sha256').update(JSON.stringify(doc)).digest('hex');
}

export interface PublishResult extends ValidationResult {
  published: boolean;
  unchanged?: boolean;
  offeringVersionId?: number;
}

/**
 * Valideert een aanbodbestand voor een geregistreerde deelnemer en publiceert het.
 * Bij een fout wordt niets gewijzigd: de laatst geldige versie blijft staan.
 */
export async function publishOffering(
  db: Db,
  providerId: string,
  input: unknown,
  opts: { source: 'file' | 'portal'; publishedBy?: string; now?: Date },
): Promise<PublishResult> {
  const [provider] = await db.select().from(providers).where(eq(providers.id, providerId));
  if (!provider) throw new Error(`Onbekende aanbieder ${providerId}`);
  if (provider.status !== 'active') throw new Error('Een beëindigde deelnemer kan niet publiceren.');

  const ctx = await loadValidationContext(db, formatRegistrationId(provider.registrationIcd, provider.registrationIdentifier));
  const result = validateOffering(input, ctx);
  if (!result.valid || !result.document) return { ...result, published: false };

  const doc = result.document;
  const hash = hashDocument(doc);
  const now = opts.now ?? new Date();

  return db.transaction(async (tx) => {
    const [last] = await tx
      .select({ id: offeringVersions.id, hash: offeringVersions.contentHash })
      .from(offeringVersions)
      .where(eq(offeringVersions.providerId, providerId))
      .orderBy(desc(offeringVersions.id))
      .limit(1);
    // Ongewijzigd bestand: alleen de bevestiging bijwerken.
    if (last && last.hash === hash) {
      await tx.update(providers).set({ lastConfirmedAt: now, unconfirmedSince: null }).where(eq(providers.id, providerId));
      return { ...result, published: true, unchanged: true, offeringVersionId: last.id };
    }

    const [version] = await tx
      .insert(offeringVersions)
      .values({ providerId, source: opts.source, document: doc, contentHash: hash, issues: result.issues, publishedAt: now, publishedBy: opts.publishedBy ?? null })
      .returning({ id: offeringVersions.id });

    await tx.delete(capabilities).where(eq(capabilities.providerId, providerId));
    if (doc.capabilities.length) {
      await tx.insert(capabilities).values(
        doc.capabilities.map((c, i) => ({
          providerId,
          offeringVersionId: version!.id,
          position: i,
          serviceCode: c.serviceCode,
          deliveryModel: c.deliveryModel,
          environmentSuitability: c.environmentSuitability,
          standards: c.supportedStandards ?? [],
          maturity: c.maturity,
          serviceLevelIndication: c.serviceLevelIndication ?? null,
          description: c.description ?? null,
          productName: c.product?.name ?? null,
          productUrl: c.product?.url ?? null,
        })),
      );
    }

    const p = doc.provider;
    await tx
      .update(providers)
      .set({
        name: p.name,
        website: p.website,
        description: p.description ?? null,
        roles: p.roles,
        contact: p.contact,
        route: opts.source,
        lastChangedAt: now,
        lastConfirmedAt: now,
        unconfirmedSince: null,
      })
      .where(eq(providers.id, providerId));

    return { ...result, published: true, offeringVersionId: version!.id };
  });
}
