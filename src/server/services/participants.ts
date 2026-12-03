import { and, asc, count, desc, eq, ilike, isNull, or, sql, type SQL } from 'drizzle-orm';
import type { Db } from '../db/client';
import { auditLog, offeringVersions, providers, registrationSchemes, sessions, sources, users } from '../db/schema';
import { parseRegistrationId } from '../../domain/registration';
import { registrableDomain } from '../../domain/domains';
import { byName } from '../../domain/neutrality/sort';

/** Fout die de beheerder op het scherm ziet. */
export class AdminError extends Error {}

async function audit(db: Pick<Db, 'insert'>, actor: string, action: string, target: string | null, details?: unknown) {
  await db.insert(auditLog).values({ actor, action, target, details: details ?? null });
}

/** Maakt een slug van een organisatienaam: kleine letters, zonder rechtsvorm. */
export function slugFromName(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\b(b\.?v\.?|n\.?v\.?|bv|nv|vof|gmbh|ltd|srl|sa)(?=\s|$|[^a-z])/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

export interface RegisterInput {
  name: string;
  registrationId: string;
  website: string;
  mouVersion: string;
  slug?: string;
  registeredAt?: string;
}

/**
 * Registreert een deelnemer na ondertekening van de MoU. Het geregistreerde domein (voor de
 * domeincontrole van route A) is het registreerbare domein van de website.
 */
export async function registerParticipant(db: Db, input: RegisterInput, actor: string): Promise<{ id: string; slug: string }> {
  const name = input.name.trim();
  if (!name) throw new AdminError('Vul de naam van de organisatie in.');
  if (name.length > 120) throw new AdminError('De naam is te lang (maximaal 120 tekens).');
  const reg = parseRegistrationId(input.registrationId.trim());
  if (!reg) throw new AdminError('De registratie moet de vorm {ICD}:{identifier} hebben, bijvoorbeeld 0106:12345678.');
  const [scheme] = await db.select().from(registrationSchemes).where(eq(registrationSchemes.icd, reg.icd));
  if (!scheme) {
    const known = (await db.select({ icd: registrationSchemes.icd, label: registrationSchemes.label }).from(registrationSchemes)).map((s) => `${s.icd} (${s.label})`);
    throw new AdminError(`Onbekende ICD-code ${reg.icd}. Bekend zijn: ${known.join(', ')}.`);
  }
  if (scheme.pattern && !new RegExp(scheme.pattern).test(reg.identifier)) {
    throw new AdminError(`De identifier ${reg.identifier} past niet bij ${scheme.label}.`);
  }
  let website: URL;
  try {
    website = new URL(input.website.trim());
  } catch {
    throw new AdminError('Vul een geldige website in (https://…).');
  }
  if (website.protocol !== 'https:') throw new AdminError('De website moet met https:// beginnen.');
  const mou = input.mouVersion.trim();
  if (!mou) throw new AdminError('Vul de versie van de ondertekende MoU in.');
  const slug = (input.slug?.trim() || slugFromName(name)).toLowerCase();
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug) || slug.length > 60) throw new AdminError(`Ongeldige slug "${slug}". Gebruik kleine letters, cijfers en streepjes.`);
  const registeredAt = input.registeredAt?.trim() || new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(registeredAt)) throw new AdminError('Datum in de vorm JJJJ-MM-DD.');

  const [dupSlug] = await db.select({ id: providers.id }).from(providers).where(eq(providers.slug, slug));
  if (dupSlug) throw new AdminError(`Er is al een deelnemer met de slug "${slug}". Kies een andere slug.`);
  const [dupReg] = await db
    .select({ name: providers.name })
    .from(providers)
    .where(and(eq(providers.registrationIcd, reg.icd), eq(providers.registrationIdentifier, reg.identifier)));
  if (dupReg) throw new AdminError(`Deze registratie hoort al bij ${dupReg.name}.`);

  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(providers)
      .values({
        slug,
        name,
        registrationIcd: reg.icd,
        registrationIdentifier: reg.identifier,
        registeredDomain: registrableDomain(website.hostname),
        website: website.toString().replace(/\/$/, ''),
        mouVersion: mou,
        registeredAt,
        route: 'portal',
      })
      .returning({ id: providers.id });
    await audit(tx, actor, 'participant.register', row!.id, { slug, registration: `${reg.icd}:${reg.identifier}`, mouVersion: mou });
    return { id: row!.id, slug };
  });
}

/**
 * Beëindigt de deelname. De aanbieder verdwijnt direct uit alle openbare uitvoer, omdat die
 * uitsluitend via loadPublicCatalogue() loopt. Gegevens blijven bewaard voor het logboek.
 * De bron wordt niet meer opgehaald; gebruikers kunnen nog inloggen en zien dat de deelname is beëindigd.
 */
export async function terminateParticipant(db: Db, providerId: string, actor: string, reason?: string): Promise<void> {
  await db.transaction(async (tx) => {
    const [p] = await tx.select({ status: providers.status }).from(providers).where(eq(providers.id, providerId));
    if (!p) throw new AdminError('Onbekende deelnemer.');
    if (p.status === 'terminated') throw new AdminError('Deze deelname is al beëindigd.');
    await tx.update(providers).set({ status: 'terminated', terminatedAt: new Date() }).where(eq(providers.id, providerId));
    await audit(tx, actor, 'participant.terminate', providerId, reason?.trim() ? { reason: reason.trim() } : null);
  });
}

/** Verbergt een profiel tijdelijk, met een vastgelegde reden. De inhoud blijft ongewijzigd. */
export async function hideParticipant(db: Db, providerId: string, actor: string, reason: string): Promise<void> {
  if (!reason.trim()) throw new AdminError('Een reden is verplicht. De aanbieder ziet deze reden.');
  if (reason.trim().length > 500) throw new AdminError('De reden is te lang (maximaal 500 tekens).');
  await db.transaction(async (tx) => {
    await tx.update(providers).set({ hiddenReason: reason.trim(), hiddenAt: new Date() }).where(eq(providers.id, providerId));
    await audit(tx, actor, 'participant.hide', providerId, { reason: reason.trim() });
  });
}

export async function unhideParticipant(db: Db, providerId: string, actor: string): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.update(providers).set({ hiddenReason: null, hiddenAt: null }).where(eq(providers.id, providerId));
    await audit(tx, actor, 'participant.unhide', providerId);
  });
}

/** Trekt de toegang van een gebruiker in (beheerder; ook voor gebruikers van andere aanbieders). */
export async function disableUserByAdmin(db: Db, userId: string, actor: { id: string; email: string }): Promise<void> {
  if (userId === actor.id) throw new AdminError('Je kunt je eigen toegang niet intrekken.');
  const [u] = await db.select().from(users).where(eq(users.id, userId));
  if (!u) throw new AdminError('Onbekende gebruiker.');
  if (u.disabledAt) return;
  await db.transaction(async (tx) => {
    await tx.update(users).set({ disabledAt: new Date() }).where(eq(users.id, userId));
    await tx.delete(sessions).where(eq(sessions.userId, userId));
    await audit(tx, actor.email, 'user.disable', u.providerId, { email: u.email });
  });
}

export async function listParticipants(db: Db) {
  const rows = await db
    .select({
      id: providers.id,
      slug: providers.slug,
      name: providers.name,
      status: providers.status,
      route: providers.route,
      hiddenReason: providers.hiddenReason,
      unconfirmedSince: providers.unconfirmedSince,
      registeredAt: providers.registeredAt,
      registrationIcd: providers.registrationIcd,
      registrationIdentifier: providers.registrationIdentifier,
      // Volledig gekwalificeerd: drizzle laat de tabelnaam weg in een subquery, waardoor "id" dubbelzinnig wordt.
      activeUsers: sql<number>`(select count(*)::int from app_user u where u.provider_id = provider.id and u.disabled_at is null)`,
      lastPublished: sql<Date | null>`(select max(v.published_at) from offering_version v where v.provider_id = provider.id)`,
    })
    .from(providers);
  return rows.map((r) => ({ ...r, lastPublished: r.lastPublished ? new Date(r.lastPublished) : null })).sort(byName);
}

export async function getParticipant(db: Db, slug: string) {
  const [p] = await db.select().from(providers).where(eq(providers.slug, slug));
  if (!p) return null;
  const [userRows, source, versions] = await Promise.all([
    db.select().from(users).where(eq(users.providerId, p.id)).orderBy(asc(users.email)),
    db.select().from(sources).where(eq(sources.providerId, p.id)),
    db
      .select({ id: offeringVersions.id, source: offeringVersions.source, publishedAt: offeringVersions.publishedAt, publishedBy: offeringVersions.publishedBy, issues: offeringVersions.issues })
      .from(offeringVersions)
      .where(eq(offeringVersions.providerId, p.id))
      .orderBy(desc(offeringVersions.id))
      .limit(10),
  ]);
  return { provider: p, users: userRows, source: source[0] ?? null, versions };
}

// --- Logboek ---------------------------------------------------------------------

export const AUDIT_PAGE_SIZE = 50;

export async function listAudit(db: Db, filter: { q?: string; action?: string; page?: number } = {}) {
  const conds: SQL[] = [];
  if (filter.action) conds.push(eq(auditLog.action, filter.action));
  if (filter.q?.trim()) {
    const like = `%${filter.q.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    conds.push(or(ilike(auditLog.actor, like), ilike(auditLog.target, like), sql`${auditLog.details}::text ilike ${like}`)!);
  }
  const where = conds.length ? and(...conds) : undefined;
  const page = Math.max(1, Math.floor(filter.page ?? 1));
  const [rows, [total], actions, names] = await Promise.all([
    db.select().from(auditLog).where(where).orderBy(desc(auditLog.id)).limit(AUDIT_PAGE_SIZE).offset((page - 1) * AUDIT_PAGE_SIZE),
    db.select({ n: count() }).from(auditLog).where(where),
    db.selectDistinct({ action: auditLog.action }).from(auditLog).orderBy(asc(auditLog.action)),
    db.select({ id: providers.id, name: providers.name }).from(providers),
  ]);
  // Doel leesbaar maken: een provider-id wordt de naam.
  const nameById = new Map(names.map((n) => [n.id, n.name]));
  return {
    rows: rows.map((r) => ({ ...r, targetName: r.target ? (nameById.get(r.target) ?? null) : null })),
    total: total!.n,
    page,
    pages: Math.max(1, Math.ceil(total!.n / AUDIT_PAGE_SIZE)),
    actions: actions.map((a) => a.action),
  };
}

/** Actieve gebruikers zonder aanbieder: de beheerders. */
export async function listAdmins(db: Db) {
  return db.select().from(users).where(and(eq(users.role, 'admin'), isNull(users.disabledAt))).orderBy(asc(users.email));
}
