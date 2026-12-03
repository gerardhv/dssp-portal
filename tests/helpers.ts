import { readFileSync } from 'node:fs';
import path from 'node:path';
import { openDatabase, setDatabaseForTests, type Database } from '../src/server/db/client';
import { seedDatabase } from '../src/server/seed';
import type { ValidationContext } from '../src/domain/offering/types';
import { DEFAULT_SCHEMES } from '../src/domain/registration';

export const root = path.resolve(__dirname, '..');
export const readJson = <T = any>(rel: string): T => JSON.parse(readFileSync(path.join(root, rel), 'utf8'));
export const clone = <T>(v: T): T => structuredClone(v);

/** Een verse, gevulde database in het geheugen, ook gebruikt door de pagina's via getDb(). */
export async function freshDatabase(opts: { seed?: boolean } = {}): Promise<Database> {
  const database = await openDatabase('memory://');
  await database.migrate();
  if (opts.seed !== false) await seedDatabase(database.db);
  setDatabaseForTests(database);
  return database;
}

/** Validatiecontext rechtstreeks uit data-space-services.json, zonder database. */
export function fileContext(expectedRegistrationId?: string): ValidationContext {
  const model = readJson('data/data-space-services.json');
  return {
    services: new Map(model.services.map((s: any) => [s.code, { name: s.name, status: 'active' }])),
    standards: new Set(model.standards.map((s: any) => s.name)),
    schemes: new Map(DEFAULT_SCHEMES.map((s) => [s.icd, { label: s.label, pattern: s.pattern }])),
    ...(expectedRegistrationId ? { expectedRegistrationId } : {}),
  };
}
