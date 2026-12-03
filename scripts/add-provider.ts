/**
 * Deelnemer registreren vanaf de opdrachtregel. In de portal kan dit ook: Beheer > Deelnemers.
 *
 *   npm run admin:provider -- --name "Organisatie B.V." --registration 0106:12345678  *     --website https://www.organisatie.nl --mou 1.0 [--slug organisatie] [--date 2026-12-03]
 *
 * Daarna: npm run admin:invite -- --email … --provider <slug>
 */
import { parseArgs } from 'node:util';
import { openDatabase } from '../src/server/db/client';
import { AdminError, registerParticipant } from '../src/server/services/participants';

const { values } = parseArgs({
  options: {
    name: { type: 'string' },
    registration: { type: 'string' },
    website: { type: 'string' },
    mou: { type: 'string' },
    slug: { type: 'string' },
    date: { type: 'string' },
  },
});
if (!values.name || !values.registration || !values.website || !values.mou) {
  console.error('Verplicht: --name, --registration, --website, --mou');
  process.exit(2);
}
const database = await openDatabase();
try {
  const r = await registerParticipant(
    database.db,
    { name: values.name, registrationId: values.registration, website: values.website, mouVersion: values.mou, slug: values.slug, registeredAt: values.date },
    'beheer (CLI)',
  );
  console.log(`Geregistreerd: ${values.name} (slug: ${r.slug}). Nodig nu een gebruiker uit met npm run admin:invite -- --email … --provider ${r.slug}`);
} catch (e) {
  if (!(e instanceof AdminError)) throw e;
  console.error(e.message);
  process.exitCode = 2;
} finally {
  await database.close();
}
