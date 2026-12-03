import { and, asc, eq, isNull } from 'drizzle-orm';
import type { Db } from './db/client';
import { capabilities, categories, providers, registrationSchemes, serviceModelImports, services, standards } from './db/schema';
import { byName } from '../domain/neutrality/sort';
import { displayRegistration, formatRegistrationId, type RegistrationScheme } from '../domain/registration';
import { SCHEMA_VERSION } from '../domain/offering/enums';
import type { OfferingDocument } from '../domain/offering/types';

export interface Category {
  key: string;
  name: string;
  description: string;
}

export interface Service {
  code: string;
  name: string;
  categoryKey: string;
  nature: string;
  dsscServiceType: string | null;
  definition: string;
  status: string;
}

export interface PublicProvider {
  id: string;
  slug: string;
  name: string;
  registrationId: string;
  registrationLabel: string;
  website: string;
  description: string | null;
  logoPath: string | null;
  roles: string[];
  contact: string | null;
  mouVersion: string;
  registeredAt: string;
  route: 'file' | 'portal';
  sourceUrl: string | null;
  lastChangedAt: Date | null;
  lastConfirmedAt: Date | null;
  notRecentlyConfirmed: boolean;
}

export interface PublicCapability {
  id: number;
  providerId: string;
  serviceCode: string;
  position: number;
  deliveryModel: string[];
  environmentSuitability: string[];
  /** Alleen standaarden die op de lijst staan. */
  standards: string[];
  maturity: string;
  serviceLevelIndication: string | null;
  description: string | null;
  productName: string | null;
  productUrl: string | null;
}

export interface PublicCatalogue {
  categories: Category[];
  /** Alleen actieve diensten, in de volgorde van het model. */
  services: Service[];
  standards: { name: string; type: string }[];
  /** Alleen actieve, niet-verborgen deelnemers, op alfabet. */
  providers: PublicProvider[];
  /** Alleen claims van die deelnemers op actieve diensten. */
  capabilities: PublicCapability[];
  modelVersion: { exported: string | null; importedAt: Date } | null;
  // Afgeleide opzoektabellen
  serviceByCode: Map<string, Service>;
  providerById: Map<string, PublicProvider>;
  providerBySlug: Map<string, PublicProvider>;
  capabilitiesByService: Map<string, PublicCapability[]>;
  capabilitiesByProvider: Map<string, PublicCapability[]>;
}

/**
 * De enige bron voor openbare uitvoer. Pagina's, matrix, zoeken en de JSON-endpoints lezen
 * aanbieders uitsluitend via deze functie, zodat een beëindigde of verborgen deelnemer nergens
 * kan blijven staan.
 */
export async function loadPublicCatalogue(db: Db): Promise<PublicCatalogue> {
  const [cats, svcs, stds, provs, caps, schemes, model] = await Promise.all([
    db.select().from(categories).orderBy(asc(categories.position)),
    db.select().from(services).where(eq(services.status, 'active')).orderBy(asc(services.position)),
    db.select({ name: standards.name, type: standards.type }).from(standards).where(eq(standards.status, 'active')),
    db
      .select({
        id: providers.id,
        slug: providers.slug,
        name: providers.name,
        icd: providers.registrationIcd,
        identifier: providers.registrationIdentifier,
        website: providers.website,
        description: providers.description,
        hasLogo: providers.logoMime,
        logoUpdatedAt: providers.logoUpdatedAt,
        roles: providers.roles,
        contact: providers.contact,
        mouVersion: providers.mouVersion,
        registeredAt: providers.registeredAt,
        route: providers.route,
        sourceUrl: providers.sourceUrl,
        lastChangedAt: providers.lastChangedAt,
        lastConfirmedAt: providers.lastConfirmedAt,
        unconfirmedSince: providers.unconfirmedSince,
      })
      .from(providers)
      .where(and(eq(providers.status, 'active'), isNull(providers.hiddenReason))),
    db
      .select({
        id: capabilities.id,
        providerId: capabilities.providerId,
        serviceCode: capabilities.serviceCode,
        position: capabilities.position,
        deliveryModel: capabilities.deliveryModel,
        environmentSuitability: capabilities.environmentSuitability,
        standards: capabilities.standards,
        maturity: capabilities.maturity,
        serviceLevelIndication: capabilities.serviceLevelIndication,
        description: capabilities.description,
        productName: capabilities.productName,
        productUrl: capabilities.productUrl,
      })
      .from(capabilities)
      .innerJoin(providers, eq(providers.id, capabilities.providerId))
      .innerJoin(services, eq(services.code, capabilities.serviceCode))
      .where(and(eq(providers.status, 'active'), isNull(providers.hiddenReason), eq(services.status, 'active'))),
    db.select().from(registrationSchemes),
    db
      .select({ exported: serviceModelImports.exported, importedAt: serviceModelImports.importedAt })
      .from(serviceModelImports)
      .orderBy(asc(serviceModelImports.id)),
  ]);

  const schemeMap = new Map<string, RegistrationScheme>(schemes.map((s) => [s.icd, s]));
  const activeStandards = new Set(stds.map((s) => s.name));

  const publicProviders: PublicProvider[] = provs
    .map((p) => ({
      id: p.id,
      slug: p.slug,
      name: p.name,
      registrationId: formatRegistrationId(p.icd, p.identifier),
      registrationLabel: displayRegistration(p.icd, p.identifier, schemeMap),
      website: p.website,
      description: p.description,
      logoPath: p.hasLogo ? `/logos/${p.slug}-${p.logoUpdatedAt ? p.logoUpdatedAt.getTime().toString(36) : '0'}.webp` : null,
      roles: p.roles,
      contact: p.contact,
      mouVersion: p.mouVersion,
      registeredAt: p.registeredAt,
      route: p.route === 'file' ? ('file' as const) : ('portal' as const),
      sourceUrl: p.route === 'file' ? p.sourceUrl : null,
      lastChangedAt: p.lastChangedAt,
      lastConfirmedAt: p.lastConfirmedAt,
      notRecentlyConfirmed: p.unconfirmedSince !== null,
    }))
    .sort(byName);

  const publicCaps: PublicCapability[] = caps.map((c) => ({ ...c, standards: c.standards.filter((s) => activeStandards.has(s)) }));

  const providerById = new Map(publicProviders.map((p) => [p.id, p]));
  const order = new Map(publicProviders.map((p, i) => [p.id, i]));
  // Binnen een dienst: op alfabet van aanbieder, daarna op volgorde in het bestand.
  publicCaps.sort((a, b) => order.get(a.providerId)! - order.get(b.providerId)! || a.position - b.position);

  const group = <K>(key: (c: PublicCapability) => K) => {
    const m = new Map<K, PublicCapability[]>();
    for (const c of publicCaps) {
      const k = key(c);
      const list = m.get(k);
      if (list) list.push(c);
      else m.set(k, [c]);
    }
    return m;
  };

  const last = model.at(-1);
  return {
    categories: cats.map(({ key, name, description }) => ({ key, name, description })),
    services: svcs,
    standards: stds.sort((a, b) => a.name.localeCompare(b.name, 'nl')),
    providers: publicProviders,
    capabilities: publicCaps,
    modelVersion: last ? { exported: last.exported, importedAt: last.importedAt } : null,
    serviceByCode: new Map(svcs.map((s) => [s.code, s])),
    providerById,
    providerBySlug: new Map(publicProviders.map((p) => [p.slug, p])),
    capabilitiesByService: group((c) => c.serviceCode),
    capabilitiesByProvider: group((c) => c.providerId),
  };
}

/** Bouwt een v1-aanbodbestand uit openbare gegevens (voor catalogue.json en offering.json). */
export function toOfferingDocument(cat: PublicCatalogue, p: PublicProvider, baseUrl: string): OfferingDocument {
  const caps = cat.capabilitiesByProvider.get(p.id) ?? [];
  return {
    $schema: `${baseUrl}/schema/offering/v1.json`,
    schemaVersion: SCHEMA_VERSION,
    updated: (p.lastChangedAt ?? new Date(p.registeredAt)).toISOString().slice(0, 10),
    provider: {
      name: p.name,
      registrationId: p.registrationId,
      website: p.website,
      ...(p.description ? { description: p.description } : {}),
      // Het formaat staat alleen https-URL's toe; lokaal (http) wordt het logo weggelaten.
      ...(p.logoPath && baseUrl.startsWith('https://') ? { logoUrl: `${baseUrl}${p.logoPath}` } : {}),
      roles: p.roles,
      contact: p.contact ?? p.website,
    },
    capabilities: [...caps]
      .sort((a, b) => a.position - b.position)
      .map((c) => ({
        serviceCode: c.serviceCode,
        serviceName: cat.serviceByCode.get(c.serviceCode)?.name ?? c.serviceCode,
        deliveryModel: c.deliveryModel,
        environmentSuitability: c.environmentSuitability,
        ...(c.standards.length ? { supportedStandards: c.standards } : {}),
        maturity: c.maturity,
        ...(c.serviceLevelIndication ? { serviceLevelIndication: c.serviceLevelIndication } : {}),
        ...(c.description ? { description: c.description } : {}),
        ...(c.productName ? { product: { name: c.productName, ...(c.productUrl ? { url: c.productUrl } : {}) } } : {}),
      })),
  };
}
