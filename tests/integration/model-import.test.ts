import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Database } from '../../src/server/db/client';
import { capabilities, serviceHistory, services } from '../../src/server/db/schema';
import { importServiceModel } from '../../src/server/services/model-import';
import { loadPublicCatalogue } from '../../src/server/catalogue';
import { loadValidationContext } from '../../src/server/services/offering';
import { validateOffering } from '../../src/domain/offering/validate';
import { clone, freshDatabase, readJson } from '../helpers';

const model = readJson('data/data-space-services.json');
let database: Database;

beforeEach(async () => {
  database = await freshDatabase();
});
afterEach(async () => {
  await database.close();
});

describe('nieuwe versie van het services model', () => {
  it('droge run wijzigt niets en telt geraakte claims', async () => {
    const m = clone(model);
    m.services = m.services.filter((s: any) => s.code !== 'P17');
    const r = await importServiceModel(database.db, m, { dryRun: true });
    expect(r.applied).toBe(false);
    expect(r.diff!.withdrawn).toEqual(['P17']);
    expect(r.affectedClaims).toEqual({ P17: 2 });
    const [p17] = await database.db.select().from(services).where(eq(services.code, 'P17'));
    expect(p17!.status).toBe('active');
  });

  it('een vervallen dienst laat claims niet stil verdwijnen', async () => {
    const m = clone(model);
    m.services = m.services.filter((s: any) => s.code !== 'P17');
    const r = await importServiceModel(database.db, m, { importedBy: 'test' });
    expect(r.applied).toBe(true);

    // De dienst bestaat nog, als 'withdrawn'; de claims staan nog in de database.
    const [p17] = await database.db.select().from(services).where(eq(services.code, 'P17'));
    expect(p17!.status).toBe('withdrawn');
    const claims = await database.db.select().from(capabilities).where(eq(capabilities.serviceCode, 'P17'));
    expect(claims).toHaveLength(2);

    // Openbaar zijn ze niet meer zichtbaar.
    const cat = await loadPublicCatalogue(database.db);
    expect(cat.serviceByCode.has('P17')).toBe(false);
    expect(cat.capabilities.some((c) => c.serviceCode === 'P17')).toBe(false);
    expect(cat.services).toHaveLength(43);

    // Voor de aanbieder: een waarschuwing "verwijst naar vervallen dienst" bij valideren.
    const ctx = await loadValidationContext(database.db);
    const v = validateOffering(readJson('seed/providers/aanbieder-a.json'), ctx);
    expect(v.valid).toBe(true);
    expect(v.issues.filter((i) => i.code === 'withdrawn-service')).toHaveLength(2);

    // De wijziging is vastgelegd.
    const hist = await database.db.select().from(serviceHistory).where(eq(serviceHistory.code, 'P17'));
    expect(hist.map((h) => [h.field, h.oldValue, h.newValue])).toContainEqual(['status', 'active', 'withdrawn']);
  });

  it('een hernoemde dienst behoudt code en claims en toont de nieuwe naam', async () => {
    const m = clone(model);
    m.services.find((s: any) => s.code === 'F1').name = 'Trust Anchor Operation';
    await importServiceModel(database.db, m);
    const cat = await loadPublicCatalogue(database.db);
    expect(cat.serviceByCode.get('F1')!.name).toBe('Trust Anchor Operation');
    expect(cat.capabilitiesByService.get('F1')).toHaveLength(1);
  });

  it('een teruggekeerde dienst wordt weer actief', async () => {
    const without = clone(model);
    without.services = without.services.filter((s: any) => s.code !== 'V2');
    await importServiceModel(database.db, without);
    const r = await importServiceModel(database.db, model);
    expect(r.diff!.reinstated).toEqual(['V2']);
    const cat = await loadPublicCatalogue(database.db);
    expect(cat.capabilitiesByService.get('V2')).toHaveLength(1);
  });

  it('een vervallen standaard wordt niet meer gepubliceerd, maar blijft bij de claim bewaard', async () => {
    const m = clone(model);
    m.standards = m.standards.filter((s: any) => s.name !== 'iSHARE');
    await importServiceModel(database.db, m);
    const cat = await loadPublicCatalogue(database.db);
    expect(cat.capabilities.some((c) => c.standards.includes('iSHARE'))).toBe(false);
    const raw = await database.db.select({ s: capabilities.standards }).from(capabilities);
    expect(raw.some((r) => r.s.includes('iSHARE'))).toBe(true);
  });

  it('weigert een ongeldig bestand zonder iets te wijzigen', async () => {
    const r = await importServiceModel(database.db, { categories: [] });
    expect(r.ok).toBe(false);
    expect((await loadPublicCatalogue(database.db)).services).toHaveLength(44);
  });
});
