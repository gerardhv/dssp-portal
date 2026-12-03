/**
 * npm run db:seed                → services model + demo-aanbieders A, B en C
 * tsx scripts/seed.ts --model-only → alleen het services model (bij een lege database)
 */
import { openDatabase } from '../src/server/db/client';
import { importDefaultModel, seedDatabase } from '../src/server/seed';

const database = await openDatabase();
await database.migrate();
if (process.argv.includes('--model-only')) {
  await importDefaultModel(database.db);
  console.log('Services model aanwezig.');
} else {
  await seedDatabase(database.db, { log: (m) => console.log(m) });
}
await database.close();
