import path from 'node:path';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from './schema';

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface Database {
  db: Db;
  kind: 'postgres' | 'pglite';
  migrate(): Promise<void>;
  close(): Promise<void>;
}

const MIGRATIONS = path.resolve(process.cwd(), 'drizzle');

/**
 * Opent de database.
 * - `postgres://…` → PostgreSQL via node-postgres (productie, Docker Compose).
 * - `memory://` → PGlite in het geheugen (tests).
 * - leeg of een pad → PGlite op schijf (lokaal ontwikkelen zonder Docker).
 */
export async function openDatabase(url = process.env.DATABASE_URL): Promise<Database> {
  if (url && /^postgres(ql)?:\/\//.test(url)) {
    const { Pool } = await import('pg');
    const { drizzle } = await import('drizzle-orm/node-postgres');
    const { migrate } = await import('drizzle-orm/node-postgres/migrator');
    const pool = new Pool({ connectionString: url, max: 10 });
    const db = drizzle(pool, { schema });
    return {
      db: db as unknown as Db,
      kind: 'postgres',
      migrate: () => migrate(db, { migrationsFolder: MIGRATIONS }),
      close: () => pool.end(),
    };
  }
  const { PGlite } = await import('@electric-sql/pglite');
  const { drizzle } = await import('drizzle-orm/pglite');
  const { migrate } = await import('drizzle-orm/pglite/migrator');
  let client: InstanceType<typeof PGlite>;
  if (url === 'memory://') {
    client = new PGlite();
  } else {
    const dir = url || path.resolve(process.cwd(), '.data/pglite');
    const { mkdirSync } = await import('node:fs');
    mkdirSync(dir, { recursive: true });
    client = new PGlite(dir);
  }
  const db = drizzle(client, { schema });
  return {
    db: db as unknown as Db,
    kind: 'pglite',
    migrate: () => migrate(db, { migrationsFolder: MIGRATIONS }),
    close: () => client.close(),
  };
}

const globalKey = Symbol.for('dssp.database');
type GlobalWithDb = typeof globalThis & { [globalKey]?: Promise<Database> };

/** Eén gedeelde verbinding per proces (ook over hot reloads in dev heen). */
export function getDatabase(): Promise<Database> {
  const g = globalThis as GlobalWithDb;
  g[globalKey] ??= openDatabase();
  return g[globalKey];
}

export async function getDb(): Promise<Db> {
  return (await getDatabase()).db;
}

/** Alleen voor tests: vervang de gedeelde database. */
export function setDatabaseForTests(database: Database): void {
  (globalThis as GlobalWithDb)[globalKey] = Promise.resolve(database);
}
