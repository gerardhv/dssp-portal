/**
 * Leest een nieuwe versie van het services model in.
 *   npm run model:import -- pad/naar/data-space-services.json          (droge run)
 *   npm run model:import -- pad/naar/data-space-services.json --apply  (doorvoeren)
 * Hetzelfde kan via Beheer › Referentiedata in de portal.
 */
import { readFile } from 'node:fs/promises';
import { openDatabase } from '../src/server/db/client';
import { importServiceModel } from '../src/server/services/model-import';

const file = process.argv[2];
const apply = process.argv.includes('--apply');
if (!file) {
  console.error('Gebruik: npm run model:import -- <bestand.json> [--apply]');
  process.exit(1);
}
const database = await openDatabase();
await database.migrate();
const res = await importServiceModel(database.db, JSON.parse(await readFile(file, 'utf8')), { dryRun: !apply, importedBy: 'cli' });
console.log(JSON.stringify(res, null, 2));
if (!apply && res.ok) console.log('\nDroge run. Voeg --apply toe om door te voeren.');
await database.close();
process.exit(res.ok ? 0 : 1);
