import { and, desc, eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { auditLog, offeringDrafts, offeringVersions, providers } from '../db/schema';
import { SCHEMA_VERSION } from '../../domain/offering/enums';
import type { OfferingDocument, ValidationResult } from '../../domain/offering/types';
import { validateOffering } from '../../domain/offering/validate';
import { formatRegistrationId } from '../../domain/registration';
import { LOGO_MIME } from '../logos';
import { loadValidationContext, publishOffering, type PublishResult } from './offering';

export type LogoAction = 'keep' | 'replace' | 'remove';

export interface Draft {
  document: OfferingDocument;
  revision: number;
  logoAction: LogoAction;
  updatedAt: Date;
  updatedBy: string | null;
}

export class DraftConflictError extends Error {
  constructor() {
    super('Iemand anders heeft het concept intussen gewijzigd. Bekijk de actuele versie en probeer het opnieuw.');
  }
}

export class DraftNotAllowedError extends Error {}

const today = (now: Date) => now.toISOString().slice(0, 10);

async function providerRow(db: Db, providerId: string) {
  const [p] = await db.select().from(providers).where(eq(providers.id, providerId));
  if (!p) throw new Error(`Onbekende aanbieder ${providerId}`);
  return p;
}

export async function latestVersion(db: Db, providerId: string) {
  const [v] = await db
    .select()
    .from(offeringVersions)
    .where(eq(offeringVersions.providerId, providerId))
    .orderBy(desc(offeringVersions.id))
    .limit(1);
  return v ?? null;
}

/** Zorgt dat de vaste gegevens (registratie) altijd uit de registratie komen, niet uit het concept. */
function withFixedFields(doc: OfferingDocument, registrationId: string): OfferingDocument {
  const { logoUrl: _logo, ...provider } = doc.provider;
  const { $schema: _s, ...rest } = doc;
  return { ...rest, schemaVersion: SCHEMA_VERSION, provider: { ...provider, registrationId } };
}

/** Het concept van een aanbieder; bij de eerste keer gevuld met de laatst gepubliceerde versie. */
export async function loadDraft(db: Db, providerId: string): Promise<Draft> {
  const [row] = await db.select().from(offeringDrafts).where(eq(offeringDrafts.providerId, providerId));
  if (row) {
    return { document: row.document as OfferingDocument, revision: row.revision, logoAction: row.logoAction as LogoAction, updatedAt: row.updatedAt, updatedBy: row.updatedBy };
  }
  const p = await providerRow(db, providerId);
  const registrationId = formatRegistrationId(p.registrationIcd, p.registrationIdentifier);
  const version = await latestVersion(db, providerId);
  const base: OfferingDocument = version
    ? (version.document as OfferingDocument)
    : {
        schemaVersion: SCHEMA_VERSION,
        updated: today(new Date()),
        provider: { name: p.name, registrationId, website: p.website, roles: p.roles, contact: p.contact ?? p.website, ...(p.description ? { description: p.description } : {}) },
        capabilities: [],
      };
  const document = withFixedFields(base, registrationId);
  await db.insert(offeringDrafts).values({ providerId, document }).onConflictDoNothing();
  return loadDraft(db, providerId);
}

/** Valideert een (concept)document met dezelfde functie als route A en de validator. */
export async function validateDraftDocument(db: Db, providerId: string, doc: OfferingDocument): Promise<ValidationResult> {
  const p = await providerRow(db, providerId);
  const ctx = await loadValidationContext(db, formatRegistrationId(p.registrationIcd, p.registrationIdentifier));
  return validateOffering(doc, ctx);
}

function assertEditable(p: { status: string; route: string }) {
  if (p.status !== 'active') throw new DraftNotAllowedError('Deze deelname is beëindigd; het aanbod kan niet meer worden gewijzigd.');
  if (p.route === 'file') throw new DraftNotAllowedError('Deze aanbieder publiceert via een eigen bestand (route A). Wijzig het aanbod in dat bestand.');
}

/**
 * Wijzigt het concept. `expectedRevision` komt uit het formulier: is het concept intussen door
 * een collega gewijzigd, dan wordt niets opgeslagen (DraftConflictError).
 */
export async function saveDraft(
  db: Db,
  providerId: string,
  expectedRevision: number,
  actor: string,
  document: OfferingDocument,
  logo?: { action: LogoAction; bytes?: Uint8Array | null },
): Promise<number> {
  const p = await providerRow(db, providerId);
  assertEditable(p);
  const doc = withFixedFields(document, formatRegistrationId(p.registrationIcd, p.registrationIdentifier));
  const [row] = await db
    .update(offeringDrafts)
    .set({
      document: doc,
      revision: expectedRevision + 1,
      updatedAt: new Date(),
      updatedBy: actor,
      ...(logo ? { logoAction: logo.action, logo: logo.action === 'replace' ? (logo.bytes ?? null) : null } : {}),
    })
    .where(and(eq(offeringDrafts.providerId, providerId), eq(offeringDrafts.revision, expectedRevision)))
    .returning({ revision: offeringDrafts.revision });
  if (!row) throw new DraftConflictError();
  return row.revision;
}

const comparable = (doc: OfferingDocument) => {
  const { logoUrl: _l, ...provider } = doc.provider;
  return JSON.stringify({ provider, capabilities: doc.capabilities });
};

/** Wijkt het concept af van wat openbaar staat? */
export async function draftHasChanges(db: Db, providerId: string, draft: Draft): Promise<boolean> {
  if (draft.logoAction !== 'keep') return true;
  const v = await latestVersion(db, providerId);
  if (!v) return true;
  return comparable(draft.document) !== comparable(v.document as OfferingDocument);
}

/** Publiceert het concept via publishOffering(), inclusief een eventueel nieuw logo. */
export async function publishDraft(
  db: Db,
  providerId: string,
  expectedRevision: number,
  actor: string,
  now = new Date(),
): Promise<PublishResult> {
  const p = await providerRow(db, providerId);
  assertEditable(p);
  const [row] = await db.select().from(offeringDrafts).where(eq(offeringDrafts.providerId, providerId));
  if (!row) throw new DraftConflictError();
  if (row.revision !== expectedRevision) throw new DraftConflictError();

  const doc = { ...(row.document as OfferingDocument), updated: today(now) };
  const result = await publishOffering(db, providerId, doc, { source: 'portal', publishedBy: actor, now });
  if (!result.published) return result;

  if (row.logoAction !== 'keep') {
    const logo = row.logoAction === 'replace' ? row.logo : null;
    await db
      .update(providers)
      .set({ logo, logoMime: logo ? LOGO_MIME : null, logoUpdatedAt: logo ? now : null, lastChangedAt: now })
      .where(eq(providers.id, providerId));
  }
  await db
    .update(offeringDrafts)
    .set({ document: withFixedFields(result.document!, doc.provider.registrationId), logoAction: 'keep', logo: null, revision: row.revision + 1, updatedAt: now, updatedBy: actor })
    .where(eq(offeringDrafts.providerId, providerId));
  await db.insert(auditLog).values({
    actor,
    action: result.unchanged && row.logoAction === 'keep' ? 'offering.confirm' : 'offering.publish',
    target: providerId,
    details: { offeringVersionId: result.offeringVersionId, capabilities: doc.capabilities.length, logo: row.logoAction },
  });
  return result;
}

/** "Mijn gegevens kloppen nog": bevestigt de gepubliceerde versie zonder iets te wijzigen. */
export async function confirmPublished(db: Db, providerId: string, actor: string, now = new Date()): Promise<void> {
  const p = await providerRow(db, providerId);
  if (p.status !== 'active') throw new DraftNotAllowedError('Deze deelname is beëindigd.');
  if (!(await latestVersion(db, providerId))) throw new DraftNotAllowedError('Er is nog niets gepubliceerd om te bevestigen.');
  await db.update(providers).set({ lastConfirmedAt: now, unconfirmedSince: null }).where(eq(providers.id, providerId));
  await db.insert(auditLog).values({ actor, action: 'offering.confirm', target: providerId });
}

/**
 * Leest een extern aanbodbestand eenmalig in als concept. Er wordt niets gepubliceerd.
 * Het logo (logoUrl) wordt niet opgehaald; dat uploadt de aanbieder in het profiel.
 */
export async function importIntoDraft(
  db: Db,
  providerId: string,
  expectedRevision: number,
  actor: string,
  input: unknown,
): Promise<ValidationResult & { imported: boolean }> {
  const p = await providerRow(db, providerId);
  assertEditable(p);
  const ctx = await loadValidationContext(db, formatRegistrationId(p.registrationIcd, p.registrationIdentifier));
  const result = validateOffering(input, ctx);
  if (!result.valid || !result.document) return { ...result, imported: false };
  await saveDraft(db, providerId, expectedRevision, actor, result.document);
  await db.insert(auditLog).values({ actor, action: 'offering.import', target: providerId, details: { capabilities: result.document.capabilities.length } });
  return { ...result, imported: true };
}
