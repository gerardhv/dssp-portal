import type { APIRoute } from 'astro';
import { asc } from 'drizzle-orm';
import { getDb } from '../server/db/client';
import { categories, registrationSchemes, serviceModelImports, services, standards } from '../server/db/schema';
import { DELIVERY_MODELS, ENVIRONMENTS, MATURITY, ROLES } from '../domain/offering/enums';
import { baseUrl } from '../lib/routes';
import { licenseBlock, openJson, openOptions } from '../lib/open-data';

/** Het services model zoals de portal het gebruikt, inclusief vervallen diensten (status "withdrawn"). */
export const GET: APIRoute = async ({ request, site }) => {
  const db = await getDb();
  const [cats, svcs, stds, schemes, imports] = await Promise.all([
    db.select().from(categories).orderBy(asc(categories.position)),
    db.select().from(services).orderBy(asc(services.position)),
    db.select().from(standards).orderBy(asc(standards.name)),
    db.select().from(registrationSchemes).orderBy(asc(registrationSchemes.icd)),
    db.select({ exported: serviceModelImports.exported, importedAt: serviceModelImports.importedAt }).from(serviceModelImports).orderBy(asc(serviceModelImports.id)),
  ]);
  const last = imports.at(-1);
  const catName = new Map(cats.map((c) => [c.key, c.name]));
  return openJson(request, {
    name: 'Data Space Services Model',
    publisher: 'CoE-DSC',
    basedOn: 'DSSC Blueprint v3.0',
    modelVersion: last ? { exported: last.exported, importedAt: last.importedAt.toISOString() } : null,
    generated: new Date().toISOString(),
    license: licenseBlock,
    offeringSchema: `${baseUrl(site, request)}/schema/offering/v1.json`,
    categories: cats.map(({ key, name, description }) => ({ key, name, description })),
    services: svcs.map((s) => ({
      code: s.code,
      name: s.name,
      category: catName.get(s.categoryKey),
      categoryKey: s.categoryKey,
      nature: s.nature,
      dsscServiceType: s.dsscServiceType,
      definition: s.definition,
      status: s.status,
    })),
    enums: { deliveryModel: DELIVERY_MODELS, environmentSuitability: ENVIRONMENTS, maturity: MATURITY, roles: ROLES },
    standards: stds.map((s) => ({ name: s.name, type: s.type, status: s.status })),
    registrationSchemes: schemes.map((s) => ({ icd: s.icd, label: s.label, name: s.name, country: s.country })),
  });
};
export const OPTIONS: APIRoute = () => openOptions();
