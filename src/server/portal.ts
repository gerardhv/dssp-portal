import type { AstroGlobal } from 'astro';
import type { SessionUser } from './auth';
import { PORTAL_PATH } from './auth';

/** Origin voor links in e-mails: de publieke URL achter de proxy, lokaal de origin van het verzoek. */
export function publicOrigin(request: Request): string {
  const env = process.env.PUBLIC_BASE_URL;
  return env ? env.replace(/\/$/, '') : new URL(request.url).origin;
}

/**
 * IP-adres van de bezoeker, alleen voor de rate limit (wordt gehasht, nooit opgeslagen).
 * Achter Caddy is de laatste waarde in X-Forwarded-For het adres dat de proxy zelf zag.
 */
export function clientIp(Astro: { request: Request; clientAddress?: string }): string | null {
  const xff = Astro.request.headers.get('x-forwarded-for');
  if (xff) return xff.split(',').at(-1)!.trim() || null;
  try {
    return Astro.clientAddress ?? null;
  } catch {
    // Niet beschikbaar buiten de Node-server (bijv. in tests).
    return null;
  }
}

export const portalRoutes = {
  home: PORTAL_PATH,
  login: `${PORTAL_PATH}/inloggen`,
  confirmLogin: `${PORTAL_PATH}/inloggen/bevestigen`,
  logout: `${PORTAL_PATH}/uitloggen`,
  profile: `${PORTAL_PATH}/profiel`,
  offering: `${PORTAL_PATH}/aanbod`,
  newCapability: `${PORTAL_PATH}/aanbod/nieuw`,
  capability: (n: number) => `${PORTAL_PATH}/aanbod/${n}`,
  preview: `${PORTAL_PATH}/voorbeeld`,
  publish: `${PORTAL_PATH}/publiceren`,
  file: `${PORTAL_PATH}/bestand`,
  download: (which: 'gepubliceerd' | 'concept') => `${PORTAL_PATH}/bestand/${which}.json`,
  colleagues: `${PORTAL_PATH}/collegas`,
  validator: `${PORTAL_PATH}/validator`,
  source: `${PORTAL_PATH}/bron`,
  adminSources: `${PORTAL_PATH}/beheer/bronnen`,
  adminParticipants: `${PORTAL_PATH}/beheer/deelnemers`,
  adminParticipant: (slug: string) => `${PORTAL_PATH}/beheer/deelnemers/${encodeURIComponent(slug)}`,
  adminReference: `${PORTAL_PATH}/beheer/referentiedata`,
  adminLog: `${PORTAL_PATH}/beheer/logboek`,
};

/** Paden onder /portaal die zonder sessie bereikbaar zijn. */
export const PUBLIC_PORTAL_PATHS = new Set([portalRoutes.login, portalRoutes.confirmLogin]);

export type ProviderUser = SessionUser & { provider: NonNullable<SessionUser['provider']> };

/**
 * Tweede slot naast de middleware: elke portaalpagina haalt de aanbieder uitsluitend uit de sessie,
 * nooit uit de URL of het formulier. Zo kan een aanbieder nooit gegevens van een ander zien of wijzigen.
 */
export function requireProviderUser(Astro: Pick<AstroGlobal, 'locals' | 'redirect'>): ProviderUser | Response {
  const user = Astro.locals.user;
  if (!user) return Astro.redirect(portalRoutes.login, 303);
  if (!user.provider) return Astro.redirect(portalRoutes.home, 303);
  return user as ProviderUser;
}

export function requireAdmin(Astro: Pick<AstroGlobal, 'locals' | 'redirect'>): SessionUser | Response {
  const user = Astro.locals.user;
  if (!user) return Astro.redirect(portalRoutes.login, 303);
  if (user.role !== 'admin') return new Response('Niet gevonden', { status: 404 });
  return user;
}

export function requireUser(Astro: Pick<AstroGlobal, 'locals' | 'redirect'>): SessionUser | Response {
  return Astro.locals.user ?? Astro.redirect(portalRoutes.login, 303);
}

/** Vaste meldingen na een actie (via ?melding=…, zodat er geen cookie voor nodig is). */
export const NOTICES: Record<string, string> = {
  gepubliceerd: 'Je aanbod is gepubliceerd en staat nu in de openbare catalogus.',
  ongewijzigd: 'Er was niets gewijzigd. We hebben genoteerd dat je gegevens nog kloppen.',
  bevestigd: 'Bedankt. We hebben genoteerd dat je gegevens nog kloppen.',
  opgeslagen: 'Opgeslagen in je concept. Het is nog niet openbaar: publiceer om het zichtbaar te maken.',
  verwijderd: 'De regel is uit je concept verwijderd. Publiceer om dit openbaar door te voeren.',
  geimporteerd: 'Het bestand is ingelezen als concept. Controleer het en publiceer daarna.',
  uitgenodigd: 'De uitnodiging is verstuurd.',
  ingetrokken: 'De toegang is ingetrokken.',
  uitgelogd: 'Je bent uitgelogd.',
  route_b: 'Je gebruikt nu weer de portal (route B). Je laatst gepubliceerde versie staat klaar als concept.',
  goedgekeurd: 'De URL is goedgekeurd en direct opgehaald.',
  afgewezen: 'De URL is afgewezen. De aanbieder krijgt bericht.',
  geregistreerd: 'De deelnemer is geregistreerd. Nodig nu de eerste gebruiker uit.',
  verborgen: 'Het profiel is verborgen.',
  getoond: 'Het profiel is weer zichtbaar.',
  beeindigd: 'De deelname is beëindigd.',
  model: 'De nieuwe versie van het services model is ingelezen.',
  standaard: 'De standaardenlijst is bijgewerkt.',
};

export function notice(url: URL): string | undefined {
  const key = url.searchParams.get('melding');
  return key ? NOTICES[key] : undefined;
}
