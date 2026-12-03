import { eq, inArray, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { auditLog, capabilities, categories, registrationSchemes, serviceHistory, serviceModelImports, services, standards } from '../db/schema';
import { checkServiceModelFile, diffServiceModel, toServiceRecords } from '../../domain/model/parse';
import type { ModelDiff, ServiceRecord } from '../../domain/model/types';
import { DEFAULT_SCHEMES } from '../../domain/registration';

export interface ModelImportResult {
  ok: boolean;
  errors: string[];
  diff?: ModelDiff;
  /** Aantal gepubliceerde claims per dienst die door deze import vervalt. */
  affectedClaims?: Record<string, number>;
  applied: boolean;
  importId?: number;
}

async function currentState(db: Db) {
  const svc = (await db.select().from(services)) as ServiceRecord[];
  // Door de beheerder toegevoegde standaarden doen niet mee in het verschil: een modelimport trekt ze niet in.
  const std = await db.select({ name: standards.name, status: standards.status }).from(standards).where(eq(standards.origin, 'model'));
  return { svc, std };
}

/**
 * Leest een nieuwe versie van het services model in. Met `dryRun` wordt alleen het verschil berekend.
 * Diensten worden nooit verwijderd: ontbreekt een code, dan krijgt hij status 'withdrawn' en blijven
 * de claims die ernaar verwijzen bestaan (zichtbaar voor aanbieder en beheerder).
 */
export async function importServiceModel(
  db: Db,
  input: unknown,
  opts: { dryRun?: boolean; importedBy?: string } = {},
): Promise<ModelImportResult> {
  const { file, errors } = checkServiceModelFile(input);
  if (!file) return { ok: false, errors, applied: false };

  const incoming = toServiceRecords(file);
  const { svc, std } = await currentState(db);
  const diff = diffServiceModel(svc, incoming, std, file.standards.map((s) => s.name));

  const affectedClaims: Record<string, number> = {};
  if (diff.withdrawn.length) {
    const rows = await db
      .select({ code: capabilities.serviceCode, n: sql<number>`count(*)::int` })
      .from(capabilities)
      .where(inArray(capabilities.serviceCode, diff.withdrawn))
      .groupBy(capabilities.serviceCode);
    for (const r of rows) affectedClaims[r.code] = r.n;
  }

  if (opts.dryRun) return { ok: true, errors: [], diff, affectedClaims, applied: false };

  const importId = await db.transaction(async (tx) => {
    const [imp] = await tx
      .insert(serviceModelImports)
      .values({
        exported: file.exported ?? null,
        source: file.source ?? null,
        importedBy: opts.importedBy ?? null,
        document: file,
        summary: { diff, affectedClaims },
      })
      .returning({ id: serviceModelImports.id });

    for (const [i, c] of file.categories.entries()) {
      await tx
        .insert(categories)
        .values({ key: c.key, name: c.name, description: c.description ?? '', position: i })
        .onConflictDoUpdate({ target: categories.key, set: { name: c.name, description: c.description ?? '', position: i } });
    }

    const old = new Map(svc.map((s) => [s.code, s]));
    for (const [i, s] of incoming.entries()) {
      const prev = old.get(s.code);
      if (prev) {
        for (const field of ['name', 'categoryKey', 'nature', 'dsscServiceType', 'definition', 'status'] as const) {
          if (prev[field] !== s[field]) {
            await tx.insert(serviceHistory).values({ code: s.code, field, oldValue: prev[field], newValue: s[field], importId: imp!.id });
          }
        }
      }
      await tx
        .insert(services)
        .values({ ...s, position: i })
        .onConflictDoUpdate({
          target: services.code,
          set: { ...s, position: i, withdrawnAt: null },
        });
    }
    for (const code of diff.withdrawn) {
      await tx.update(services).set({ status: 'withdrawn', withdrawnAt: new Date() }).where(eq(services.code, code));
      await tx.insert(serviceHistory).values({ code, field: 'status', oldValue: 'active', newValue: 'withdrawn', importId: imp!.id });
    }

    for (const s of file.standards) {
      await tx
        .insert(standards)
        .values({ name: s.name, type: s.type, status: 'active', origin: 'model' })
        .onConflictDoUpdate({ target: standards.name, set: { type: s.type, status: 'active', origin: 'model' } });
    }
    if (diff.standardsWithdrawn.length) {
      await tx.update(standards).set({ status: 'withdrawn' }).where(inArray(standards.name, diff.standardsWithdrawn));
    }

    await tx.insert(auditLog).values({ actor: opts.importedBy ?? 'systeem', action: 'model.import', target: String(imp!.id), details: { exported: file.exported ?? null, diff } });

    for (const s of DEFAULT_SCHEMES) {
      await tx.insert(registrationSchemes).values(s).onConflictDoNothing();
    }
    return imp!.id;
  });

  return { ok: true, errors: [], diff, affectedClaims, applied: true, importId };
}
