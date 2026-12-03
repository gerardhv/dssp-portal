/** Alle paden op één plek, zodat later een /en/-variant kan worden toegevoegd. */
export const routes = {
  home: '/',
  services: '/diensten',
  service: (code: string) => `/diensten/${encodeURIComponent(code)}`,
  providers: '/aanbieders',
  provider: (slug: string) => `/aanbieders/${encodeURIComponent(slug)}`,
  matrix: '/matrix',
  search: '/zoeken',
  page: (slug: string) => `/${slug}`,
  developers: '/ontwikkelaars',
  spec: '/ontwikkelaars/specificatie',
  validator: '/ontwikkelaars/validator',
  schema: '/schema/offering/v1.json',
  servicesJson: '/services.json',
  catalogueJson: '/catalogue.json',
  exampleJson: '/examples/offering.json',
  providerOffering: (slug: string) => `/providers/${encodeURIComponent(slug)}/offering.json`,
};

export const CATEGORY_CLASS: Record<string, string> = {
  federation: 'cat-federation',
  'participant-agent': 'cat-participant',
  'value-creation': 'cat-value',
};

export const LICENSE = {
  id: 'CC-BY-4.0',
  name: 'Creative Commons Naamsvermelding 4.0 Internationaal (CC BY 4.0)',
  url: 'https://creativecommons.org/licenses/by/4.0/',
  attribution: 'Data Sharing Solution Providers, gefaciliteerd door CoE-DSC',
};

export function baseUrl(site: URL | undefined, request?: Request): string {
  const fromEnv = process.env.PUBLIC_BASE_URL;
  if (fromEnv) return fromEnv.replace(/\/$/, '');
  if (site) return site.origin;
  return request ? new URL(request.url).origin : '';
}

/** Alleen https-links van aanbieders tonen (ze zijn bij invoer al gecontroleerd; dit is een tweede slot). */
export function safeHref(url: string | null | undefined): string | undefined {
  if (!url) return undefined;
  return /^https:\/\/[^\s]+$/.test(url) ? url : undefined;
}

export function contactHref(contact: string | null | undefined): string | undefined {
  if (!contact) return undefined;
  if (contact.startsWith('https://')) return safeHref(contact);
  if (/^[^\s@<>"]+@[^\s@<>"]+$/.test(contact)) return `mailto:${contact}`;
  return undefined;
}
