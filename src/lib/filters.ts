import { DELIVERY_MODELS, ENVIRONMENTS, MATURITY } from '../domain/offering/enums';
import { compareNames, compareText } from '../domain/neutrality/sort';
import type { PublicCapability, PublicProvider } from '../server/catalogue';

export type SortKey = 'aanbieder' | 'maturity' | 'product';
export const SORT_KEYS: SortKey[] = ['aanbieder', 'maturity', 'product'];

export interface CapabilityFilters {
  delivery: string[];
  environment: string[];
  standard: string[];
  maturity: string[];
  sort: SortKey;
}

export const FILTER_PARAMS = { delivery: 'levering', environment: 'omgeving', standard: 'standaard', maturity: 'maturity', sort: 'sorteer' } as const;

/** Leest filters uit de querystring; onbekende waarden worden genegeerd. */
export function parseFilters(params: URLSearchParams, knownStandards: Set<string>): CapabilityFilters {
  const pick = (name: string, allowed: (v: string) => boolean) => [...new Set(params.getAll(name).filter(allowed))];
  const sort = params.get(FILTER_PARAMS.sort) as SortKey | null;
  return {
    delivery: pick(FILTER_PARAMS.delivery, (v) => DELIVERY_MODELS.includes(v)),
    environment: pick(FILTER_PARAMS.environment, (v) => ENVIRONMENTS.includes(v)),
    standard: pick(FILTER_PARAMS.standard, (v) => knownStandards.has(v)),
    maturity: pick(FILTER_PARAMS.maturity, (v) => MATURITY.includes(v)),
    sort: sort && SORT_KEYS.includes(sort) ? sort : 'aanbieder',
  };
}

export function hasActiveFilters(f: CapabilityFilters): boolean {
  return f.delivery.length + f.environment.length + f.standard.length + f.maturity.length > 0;
}

/** Binnen een kenmerk: één van de gekozen waarden volstaat (OF). Tussen kenmerken: alle (EN). */
export function applyFilters(
  caps: PublicCapability[],
  f: CapabilityFilters,
  providerById: Map<string, PublicProvider>,
): PublicCapability[] {
  const anyOf = (selected: string[], values: string[]) => selected.length === 0 || selected.some((s) => values.includes(s));
  const list = caps.filter(
    (c) =>
      anyOf(f.delivery, c.deliveryModel) &&
      anyOf(f.environment, c.environmentSuitability) &&
      anyOf(f.standard, c.standards) &&
      anyOf(f.maturity, [c.maturity]),
  );
  const name = (c: PublicCapability) => providerById.get(c.providerId)?.name ?? '';
  const byProvider = (a: PublicCapability, b: PublicCapability) => compareNames(name(a), name(b)) || a.position - b.position;
  const sorters: Record<SortKey, (a: PublicCapability, b: PublicCapability) => number> = {
    aanbieder: byProvider,
    // Volgorde van de keuzelijst (In development → Proven in production); dit is een objectief kenmerk, geen score.
    maturity: (a, b) => MATURITY.indexOf(a.maturity) - MATURITY.indexOf(b.maturity) || byProvider(a, b),
    product: (a, b) => compareText(a.productName ?? '￿', b.productName ?? '￿') || byProvider(a, b),
  };
  return [...list].sort(sorters[f.sort]);
}
