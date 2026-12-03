import { DELIVERY_MODELS, ENVIRONMENTS, MATURITY } from '../offering/enums';
import type { ModelDiff, ServiceModelFile, ServiceRecord } from './types';

const isStr = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;

/**
 * Controleert een services-model-bestand voordat het wordt ingelezen.
 * Geeft een lijst met fouten terug (leeg = in orde).
 */
export function checkServiceModelFile(input: unknown): { file?: ServiceModelFile; errors: string[] } {
  const errors: string[] = [];
  if (!input || typeof input !== 'object') return { errors: ['Het bestand is geen JSON-object.'] };
  const f = input as Partial<ServiceModelFile>;

  if (!Array.isArray(f.categories) || f.categories.length === 0) errors.push('"categories" ontbreekt of is leeg.');
  if (!Array.isArray(f.services) || f.services.length === 0) errors.push('"services" ontbreekt of is leeg.');
  if (!Array.isArray(f.standards)) errors.push('"standards" ontbreekt.');
  if (!f.enums || typeof f.enums !== 'object') errors.push('"enums" ontbreekt.');
  if (errors.length) return { errors };

  const catNames = new Set<string>();
  for (const [i, c] of f.categories!.entries()) {
    if (!isStr(c.key) || !isStr(c.name)) errors.push(`Categorie ${i + 1}: "key" en "name" zijn verplicht.`);
    catNames.add(c.name);
  }

  const codes = new Set<string>();
  for (const [i, s] of f.services!.entries()) {
    const where = `Dienst ${i + 1}${isStr(s.code) ? ` (${s.code})` : ''}`;
    if (!isStr(s.code) || !/^[A-Z][0-9]{1,3}$/.test(s.code)) errors.push(`${where}: ongeldige code.`);
    else if (codes.has(s.code)) errors.push(`${where}: code komt dubbel voor.`);
    codes.add(s.code);
    for (const k of ['name', 'category', 'nature', 'definition'] as const) {
      if (!isStr(s[k])) errors.push(`${where}: "${k}" is verplicht.`);
    }
    if (isStr(s.category) && !catNames.has(s.category)) errors.push(`${where}: onbekende categorie "${s.category}".`);
    if (s.dsscServiceType !== null && s.dsscServiceType !== undefined && typeof s.dsscServiceType !== 'string') {
      errors.push(`${where}: "dsscServiceType" moet tekst of null zijn.`);
    }
  }

  const names = new Set<string>();
  for (const [i, s] of f.standards!.entries()) {
    if (!isStr(s.name)) errors.push(`Standaard ${i + 1}: "name" is verplicht.`);
    else if (names.has(s.name)) errors.push(`Standaard "${s.name}" komt dubbel voor.`);
    names.add(s.name);
  }

  // De keuzelijsten zijn onderdeel van formaat v1. Wijken ze af, dan is eerst een schema-update nodig.
  const same = (a: readonly string[] | undefined, b: readonly string[]) =>
    Array.isArray(a) && a.length === b.length && a.every((v, i) => v === b[i]);
  const e = f.enums!;
  if (!same(e.deliveryModel, DELIVERY_MODELS)) errors.push('"enums.deliveryModel" wijkt af van formaat v1; daarvoor is een nieuwe schemaversie nodig.');
  if (!same(e.environmentSuitability, ENVIRONMENTS)) errors.push('"enums.environmentSuitability" wijkt af van formaat v1; daarvoor is een nieuwe schemaversie nodig.');
  if (!same(e.maturity, MATURITY)) errors.push('"enums.maturity" wijkt af van formaat v1; daarvoor is een nieuwe schemaversie nodig.');

  return errors.length ? { errors } : { file: f as ServiceModelFile, errors };
}

export function toServiceRecords(file: ServiceModelFile): ServiceRecord[] {
  const keyByName = new Map(file.categories.map((c) => [c.name, c.key]));
  return file.services.map((s) => ({
    code: s.code,
    name: s.name.trim(),
    categoryKey: keyByName.get(s.category)!,
    nature: s.nature.trim(),
    dsscServiceType: s.dsscServiceType ?? null,
    definition: s.definition.trim(),
    status: 'active',
  }));
}

/** Verschil tussen het huidige model en een nieuw bestand. Diensten verdwijnen nooit: ze worden 'withdrawn'. */
export function diffServiceModel(
  current: ServiceRecord[],
  incoming: ServiceRecord[],
  currentStandards: { name: string; status: string }[],
  incomingStandards: string[],
): ModelDiff {
  const cur = new Map(current.map((s) => [s.code, s]));
  const inc = new Map(incoming.map((s) => [s.code, s]));
  const diff: ModelDiff = { added: [], renamed: [], changed: [], withdrawn: [], reinstated: [], standardsAdded: [], standardsWithdrawn: [] };

  for (const s of incoming) {
    const old = cur.get(s.code);
    if (!old) {
      diff.added.push(s.code);
      continue;
    }
    if (old.status === 'withdrawn') diff.reinstated.push(s.code);
    if (old.name !== s.name) diff.renamed.push({ code: s.code, from: old.name, to: s.name });
    const fields = (['categoryKey', 'nature', 'dsscServiceType', 'definition'] as const).filter((k) => old[k] !== s[k]);
    if (fields.length) diff.changed.push({ code: s.code, fields });
  }
  for (const s of current) {
    if (s.status === 'active' && !inc.has(s.code)) diff.withdrawn.push(s.code);
  }

  const curStd = new Map(currentStandards.map((s) => [s.name, s.status]));
  const incStd = new Set(incomingStandards);
  for (const n of incomingStandards) if (curStd.get(n) !== 'active') diff.standardsAdded.push(n);
  for (const [n, st] of curStd) if (st === 'active' && !incStd.has(n)) diff.standardsWithdrawn.push(n);
  return diff;
}

export function isEmptyDiff(d: ModelDiff): boolean {
  return Object.values(d).every((v) => v.length === 0);
}
