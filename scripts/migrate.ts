import { openDatabase } from '../src/server/db/client';

const database = await openDatabase();
await database.migrate();
console.log(`Migraties uitgevoerd (${database.kind}).`);
await database.close();
