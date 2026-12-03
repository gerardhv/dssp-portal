import { and, asc, eq, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { auditLog, capabilities, providers, standards } from '../db/schema';
import { compareText } from '../../domain/neutrality/sort';
import { AdminError } from './participants';

/**
 * Standaardenlijst. Een opgegeven standaard wordt pas getoond als hij op deze lijst staat
 * (de herkenning gebeurt bij het lezen, dus toevoegen werkt direct voor alle gepubliceerde regels).
 */
export async function listStandards(db: Db) {
  const rows = await db.select().from(standards).orderBy(asc(standards.type), asc(standards.name));
  return rows.sort((a, b) => compareText(a.type, b.type) || compareText(a.name, b.name));
}

export async function standardTypes(db: Db): Promise<string[]> {
  const rows = await db.selectDistinct({ type: standards.type }).from(standards);
  return rows.map((r) => r.type).sort(compareText);
}

/**
 * Kandidaat-standaarden: namen die aanbieders opgeven maar die (nog) niet op de lijst staan,
 * met het aantal aanbieders en regels. Alleen voor de beheerder.
 */
export async function candidateStandards(db: Db) {
  const rows = await db
    .select({
      name: sql<string>`trim(s.name)`,
      providers: sql<number>`count(distinct ${capabilities.providerId})::int`,
      lines: sql<number>`count(*)::int`,
      providerNames: sql<string[]>`array_agg(distinct ${providers.name})`,
    })
    .from(capabilities)
    .innerJoin(providers, eq(providers.id, capabilities.providerId))
    .innerJoin(sql`unnest(${capabilities.standards}) as s(name)`, sql`true`)
    .where(and(eq(providers.status, 'active'), sql`trim(s.name) <> ''`, sql`not exists (select 1 from ${standards} st where st.name = trim(s.name) and st.status = 'active')`))
    .groupBy(sql`trim(s.name)`);
  return rows.sort((a, b) => b.providers - a.providers || compareText(a.name, b.name));
}

export async function addStandard(db: Db, input: { name: string; type: string }, actor: string): Promise<void> {
  const name = input.name.trim();
  const type = input.type.trim();
  if (!name) throw new AdminError('Vul de naam van de standaard in.');
  if (name.length > 100) throw new AdminError('De naam is te lang (maximaal 100 tekens).');
  if (!type) throw new AdminError('Kies een type.');
  const [existing] = await db.select().from(standards).where(eq(standards.name, name));
  if (existing?.status === 'active') throw new AdminError(`"${name}" staat al op de lijst.`);
  await db.transaction(async (tx) => {
    if (existing) await tx.update(standards).set({ status: 'active', type }).where(eq(standards.name, name));
    else await tx.insert(standards).values({ name, type, status: 'active', origin: 'admin', addedBy: actor, addedAt: new Date() });
    await tx.insert(auditLog).values({ actor, action: existing ? 'standard.reinstate' : 'standard.add', target: name, details: { type } });
  });
}

/** Alleen door de beheerder toegevoegde standaarden kunnen hier worden ingetrokken; de rest volgt het services model. */
export async function withdrawStandard(db: Db, name: string, actor: string): Promise<void> {
  const [s] = await db.select().from(standards).where(eq(standards.name, name));
  if (!s || s.status !== 'active') throw new AdminError('Deze standaard staat niet (meer) op de lijst.');
  if (s.origin !== 'admin') throw new AdminError('Deze standaard komt uit het services model. Hij verdwijnt alleen via een nieuwe versie van het model.');
  await db.transaction(async (tx) => {
    await tx.update(standards).set({ status: 'withdrawn' }).where(eq(standards.name, name));
    await tx.insert(auditLog).values({ actor, action: 'standard.withdraw', target: name });
  });
}
