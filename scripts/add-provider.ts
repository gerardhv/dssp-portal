/**
 * Deelnemer registreren (tot het beheerdeel in M4 er is).
 *
 *   npm run admin:provider -- --name "Organisatie B.V." --registration 0106:12345678 \
 *     --website https://www.organisatie.nl --mou 1.0 [--slug organisatie] [--date 2026-12-03]
 *
 * Daarna: npm run admin:invite -- --email … --provider <slug>
 */
import { parseArgs } from 'node:util';
import { openDatabase } from '../src/server/db/client';
import { auditLog, providers } from '../src/server/db/schema';
import { parseRegistrationId } from '../src/domain/registration';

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
const fail = (msg: string) => {
  console.error(msg);
  process.exit(2);
};
if (!values.name || !values.registration || !values.website || !values.mou) fail('Verplicht: --name, --registration, --website, --mou');
const reg = parseRegistrationId(values.registration!);
if (!reg) fail('Registratie moet de vorm {ICD}:{identifier} hebben, bijv. 0106:12345678.');
let website: URL;
try {
  website = new URL(values.website!);
} catch {
  fail('Ongeldige website.');
}
if (website!.protocol !== 'https:') fail('De website moet met https:// beginnen.');
const slug =
  values.slug ??
  values.name!
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\b(b\.?v\.?|n\.?v\.?|bv|nv|vof|gmbh|ltd|srl|sa)\b/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) fail(`Ongeldige slug "${slug}"; geef er een op met --slug.`);

const database = await openDatabase();
try {
  const [row] = await database.db
    .insert(providers)
    .values({
      slug,
      name: values.name!,
      registrationIcd: reg!.icd,
      registrationIdentifier: reg!.identifier,
      registeredDomain: website!.hostname.replace(/^www\./, ''),
      website: website!.toString().replace(/\/$/, ''),
      mouVersion: values.mou!,
      registeredAt: values.date ?? new Date().toISOString().slice(0, 10),
      route: 'portal',
    })
    .returning({ id: providers.id });
  await database.db.insert(auditLog).values({ actor: 'beheer (CLI)', action: 'participant.register', target: row!.id, details: { slug, registration: values.registration } });
  console.log(`Geregistreerd: ${values.name} (slug: ${slug}). Nodig nu een gebruiker uit met npm run admin:invite -- --email … --provider ${slug}`);
} catch (e) {
  const msg = (e as Error).message + String((e as { cause?: Error }).cause?.message ?? '');
  if (/unique|duplicate/i.test(msg)) fail('Er bestaat al een deelnemer met deze slug of registratie.');
  if (/foreign key/i.test(msg)) fail(`Onbekende ICD-code ${reg!.icd}. Bekend zijn: 0106 (KvK), 0190 (OIN), 0208 (KBO).`);
  throw e;
} finally {
  await database.close();
}
