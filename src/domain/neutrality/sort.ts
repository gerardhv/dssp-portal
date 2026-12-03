/**
 * Eén sortering voor alle aanbiederslijsten: alfabetisch op naam (neutraliteitseis 1).
 * Rechtsvormen tellen niet mee, zodat "Aanbieder C BV" en "Aanbieder C B.V." gelijk sorteren.
 */
const collator = new Intl.Collator('nl', { sensitivity: 'base', numeric: true });

const LEGAL_FORMS = /\s*,?\s*\b(b\.?\s?v\.?|n\.?\s?v\.?|v\.?o\.?f\.?|c\.?v\.?|bvba|nv|sa|srl|gmbh|ag|ltd|llc|inc)\.?\s*$/i;

export function sortName(name: string): string {
  return name.replace(LEGAL_FORMS, '').trim();
}

export function compareNames(a: string, b: string): number {
  return collator.compare(sortName(a), sortName(b)) || collator.compare(a, b);
}

export function byName<T extends { name: string; slug?: string }>(a: T, b: T): number {
  return compareNames(a.name, b.name) || (a.slug ?? '').localeCompare(b.slug ?? '');
}

export function compareText(a: string, b: string): number {
  return collator.compare(a, b);
}
