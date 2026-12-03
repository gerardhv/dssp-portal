/**
 * Gebruiker uitnodigen op de opdrachtregel (nodig voor de eerste beheerder; daarna kan het via Beheer).
 *
 *   npm run admin:invite -- --email naam@aanbieder.nl --provider <slug>
 *   npm run admin:invite -- --email naam@coe-dsc.nl --admin
 *
 * Met --link wordt daarnaast direct een inloglink (15 minuten geldig) getoond, voor als e-mail
 * nog niet is ingericht.
 */
import { parseArgs } from 'node:util';
import { eq } from 'drizzle-orm';
import { openDatabase } from '../src/server/db/client';
import { providers, users } from '../src/server/db/schema';
import { createLoginLink, inviteUser, normalizeEmail, UserError } from '../src/server/auth';

const { values } = parseArgs({
  options: {
    email: { type: 'string' },
    provider: { type: 'string' },
    admin: { type: 'boolean', default: false },
    link: { type: 'boolean', default: false },
  },
});
const origin = (process.env.PUBLIC_BASE_URL ?? 'http://localhost:4321').replace(/\/$/, '');
if (!values.email || (!values.provider && !values.admin) || (values.provider && values.admin)) {
  console.error('Gebruik: --email <adres> en óf --provider <slug> óf --admin [--link]');
  process.exit(2);
}

const database = await openDatabase();
try {
  let providerId: string | null = null;
  if (values.provider) {
    const [p] = await database.db.select({ id: providers.id }).from(providers).where(eq(providers.slug, values.provider));
    if (!p) throw new UserError(`Onbekende aanbieder "${values.provider}".`);
    providerId = p.id;
  }
  const r = await inviteUser(database.db, {
    email: values.email,
    role: values.admin ? 'admin' : 'provider',
    providerId,
    invitedBy: 'beheer (CLI)',
    origin,
  });
  console.log(`${r.reactivated ? 'Opnieuw toegang gegeven' : 'Uitgenodigd'}: ${normalizeEmail(values.email)}`);
  if (values.link) {
    const [u] = await database.db.select({ id: users.id }).from(users).where(eq(users.email, normalizeEmail(values.email)!));
    console.log(`Inloglink (15 minuten geldig, eenmalig): ${await createLoginLink(database.db, u!.id, origin)}`);
  }
} catch (e) {
  if (e instanceof UserError) {
    console.error(e.message);
    process.exitCode = 1;
  } else throw e;
} finally {
  await database.close();
}
