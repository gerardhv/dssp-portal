/**
 * Toont een eenmalige inloglink (15 minuten geldig) voor een bestaande, actieve gebruiker.
 * Bedoeld voor beheerders zolang e-mail nog niet is ingericht, en voor de rooktest.
 *
 *   npm run admin:login-link -- --email naam@aanbieder.nl
 */
import { parseArgs } from 'node:util';
import { and, eq, isNull } from 'drizzle-orm';
import { openDatabase } from '../src/server/db/client';
import { users } from '../src/server/db/schema';
import { createLoginLink, normalizeEmail } from '../src/server/auth';

const { values } = parseArgs({ options: { email: { type: 'string' } } });
const email = normalizeEmail(values.email);
if (!email) {
  console.error('Gebruik: --email <adres>');
  process.exit(2);
}
const origin = (process.env.PUBLIC_BASE_URL ?? 'http://localhost:4321').replace(/\/$/, '');
const database = await openDatabase();
const [u] = await database.db.select({ id: users.id }).from(users).where(and(eq(users.email, email), isNull(users.disabledAt)));
if (!u) {
  console.error('Geen actieve gebruiker met dit adres.');
  process.exitCode = 1;
} else {
  console.log(await createLoginLink(database.db, u.id, origin));
}
await database.close();
