import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import type { Db } from './db/client';
import { providers, services, sources, users } from './db/schema';
import { normalizeLogo, LOGO_MIME } from './logos';
import { importServiceModel } from './services/model-import';
import { publishOffering } from './services/offering';

interface SeedProvider {
  slug: string;
  registrationIcd: string;
  registrationIdentifier: string;
  registeredDomain: string;
  mouVersion: string;
  registeredAt: string;
  route: 'file' | 'portal';
  sourceUrl?: string;
  offering: string;
  logo?: string;
}

const root = () => process.cwd();

/** Demo-gebruikers: demo@aanbieder-a.example enz., en een beheerder. Alleen met SEED_DEMO=true. */
export const DEMO_ADMIN = 'beheer@dssp-demo.example';

export async function importDefaultModel(db: Db): Promise<void> {
  const [any] = await db.select({ code: services.code }).from(services).limit(1);
  if (any) return;
  const file = JSON.parse(await readFile(path.join(root(), 'data/data-space-services.json'), 'utf8'));
  const res = await importServiceModel(db, file, { importedBy: 'seed' });
  if (!res.ok) throw new Error(`Services model ongeldig: ${res.errors.join('; ')}`);
}

/** Vult een lege database met het services model en de fictieve aanbieders A, B en C. */
export async function seedDatabase(db: Db, opts: { log?: (msg: string) => void } = {}): Promise<void> {
  const log = opts.log ?? (() => {});
  await importDefaultModel(db);
  log('Services model ingelezen.');

  const seedDir = path.join(root(), 'seed');
  const list = JSON.parse(await readFile(path.join(seedDir, 'providers.json'), 'utf8')) as SeedProvider[];
  for (const p of list) {
    const [existing] = await db.select({ id: providers.id }).from(providers).where(eq(providers.slug, p.slug));
    if (existing) {
      log(`${p.slug} bestaat al, overgeslagen.`);
      continue;
    }
    const doc = JSON.parse(await readFile(path.join(seedDir, p.offering), 'utf8'));
    const logo = p.logo ? await normalizeLogo(await readFile(path.join(seedDir, p.logo))) : null;
    const [row] = await db
      .insert(providers)
      .values({
        slug: p.slug,
        name: doc.provider.name,
        registrationIcd: p.registrationIcd,
        registrationIdentifier: p.registrationIdentifier,
        registeredDomain: p.registeredDomain,
        website: doc.provider.website,
        mouVersion: p.mouVersion,
        registeredAt: p.registeredAt,
        route: p.route,
        sourceUrl: p.sourceUrl ?? null,
        logo,
        logoMime: logo ? LOGO_MIME : null,
        logoUpdatedAt: logo ? new Date() : null,
      })
      .returning({ id: providers.id });
    const res = await publishOffering(db, row!.id, doc, { source: p.route, publishedBy: 'seed', now: new Date(`${doc.updated}T09:00:00Z`) });
    if (!res.published) throw new Error(`Seed ${p.slug} ongeldig: ${res.issues.map((i) => `${i.path} ${i.message}`).join('; ')}`);
    const warnings = res.issues.filter((i) => i.severity !== 'error');
    log(`${p.slug} gepubliceerd${warnings.length ? ` (${warnings.length} waarschuwing(en))` : ''}.`);
    if (p.route === 'file' && p.sourceUrl) {
      // Route A: geregistreerde bron (de .example-URL is niet bereikbaar; de dagelijkse ronde meldt dat netjes).
      await db.insert(sources).values({ providerId: row!.id, url: p.sourceUrl, domainStatus: 'match', declaredBy: 'seed', declaredAt: new Date() }).onConflictDoNothing();
    }
    // Demo-gebruiker per aanbieder (fictief .example-domein, RFC 2606).
    await db.insert(users).values({ email: `demo@${p.registeredDomain}`, role: 'provider', providerId: row!.id, invitedBy: 'seed' }).onConflictDoNothing();
  }
  await db.insert(users).values({ email: DEMO_ADMIN, role: 'admin', invitedBy: 'seed' }).onConflictDoNothing();
}
