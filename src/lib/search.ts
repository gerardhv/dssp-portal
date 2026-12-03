import type { PublicCapability, PublicCatalogue, PublicProvider, Service } from '../server/catalogue';

export const normalize = (s: string) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export interface SearchResults {
  query: string;
  services: Service[];
  providers: PublicProvider[];
  capabilities: { capability: PublicCapability; provider: PublicProvider; service: Service }[];
  standards: { name: string; type: string; uses: { provider: PublicProvider; service: Service }[] }[];
  total: number;
}

/**
 * Zoekt in dienstnamen en -codes, definities, aanbieders, producten, toelichtingen en standaarden.
 * Alle termen moeten voorkomen (EN). Resultaten volgen de volgorde van het model en het alfabet,
 * nooit een relevantiescore die aanbieders onderling zou rangschikken.
 */
export function searchCatalogue(cat: PublicCatalogue, rawQuery: string): SearchResults {
  const query = rawQuery.trim().slice(0, 200);
  const terms = normalize(query).split(/\s+/).filter(Boolean);
  const empty: SearchResults = { query, services: [], providers: [], capabilities: [], standards: [], total: 0 };
  if (terms.length === 0) return empty;
  const matches = (...fields: (string | null | undefined)[]) => {
    const hay = normalize(fields.filter(Boolean).join(' \u0001 '));
    return terms.every((term) => hay.includes(term));
  };

  const services = cat.services.filter((s) => matches(s.code, s.name, s.definition, s.nature, s.dsscServiceType));
  const providers = cat.providers.filter((p) => matches(p.name, p.description, p.website, p.roles.join(' ')));
  const capabilities = cat.capabilities
    .filter((c) => matches(c.productName, c.description, c.serviceLevelIndication, c.standards.join(' ')))
    .map((c) => ({ capability: c, provider: cat.providerById.get(c.providerId)!, service: cat.serviceByCode.get(c.serviceCode)! }));
  const standards = cat.standards
    .filter((s) => matches(s.name, s.type))
    .map((s) => ({
      ...s,
      uses: cat.capabilities
        .filter((c) => c.standards.includes(s.name))
        .map((c) => ({ provider: cat.providerById.get(c.providerId)!, service: cat.serviceByCode.get(c.serviceCode)! })),
    }));

  return { query, services, providers, capabilities, standards, total: services.length + providers.length + capabilities.length + standards.length };
}
