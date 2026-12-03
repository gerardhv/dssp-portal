import { defineMiddleware } from 'astro:middleware';
import { baseUrl } from './lib/routes';
import { getDb } from './server/db/client';
import { loadSession, PORTAL_PATH, SESSION_COOKIE } from './server/auth';
import { PUBLIC_PORTAL_PATHS, portalRoutes } from './server/portal';

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "object-src 'none'",
].join('; ');

const ADMIN_PATH = `${PORTAL_PATH}/beheer`;
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * CSRF-bescherming: een POST (of andere wijzigende methode) mag alleen van de eigen origin komen.
 * Eigen origin = PUBLIC_BASE_URL (achter de proxy) of de origin van het verzoek zelf (lokaal).
 * Astro's ingebouwde checkOrigin kan dit niet: die kent het domein alleen bij het bouwen.
 */
export function isAllowedOrigin(request: Request, site: URL | undefined): boolean {
  if (SAFE_METHODS.has(request.method)) return true;
  const origin = request.headers.get('origin');
  if (!origin) {
    // Browsers sturen bij een POST altijd Origin; zonder Origin alleen weigeren als de browser zegt dat het cross-site is.
    return request.headers.get('sec-fetch-site') !== 'cross-site';
  }
  const own = new Set([new URL(request.url).origin]);
  const configured = baseUrl(site);
  if (configured) own.add(new URL(configured).origin);
  return own.has(origin);
}

/**
 * Beveiligingsheaders voor alle antwoorden. Het openbare deel zet nooit cookies (neutraliteitseis 6)
 * en laadt niets van externe domeinen.
 */
export const onRequest = defineMiddleware(async (ctx, next) => {
  const path = ctx.url.pathname;
  const isPortal = path === PORTAL_PATH || path.startsWith(`${PORTAL_PATH}/`);
  let res: Response;
  if (!isAllowedOrigin(ctx.request, ctx.site)) {
    res = new Response('Verzoek geweigerd: formulier verstuurd vanaf een ander domein.', {
      status: 403,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  } else if (isPortal) {
    // Alleen onder /portaal wordt een sessiecookie gelezen of gezet; het openbare deel blijft cookievrij.
    ctx.locals.user = await loadSession(await getDb(), ctx.cookies.get(SESSION_COOKIE)?.value);
    const user = ctx.locals.user;
    const isAdminPath = path === ADMIN_PATH || path.startsWith(`${ADMIN_PATH}/`);
    if (!user && !PUBLIC_PORTAL_PATHS.has(path)) res = ctx.redirect(portalRoutes.login, 303);
    // Tweede slot naast requireAdmin() op elke beheerpagina: niet-beheerders krijgen een 404.
    else if (isAdminPath && user?.role !== 'admin') res = new Response('Niet gevonden', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    else res = await next();
  } else {
    res = await next();
  }
  const h = res.headers;
  if (isPortal) {
    h.set('Cache-Control', 'no-store');
    h.set('X-Robots-Tag', 'noindex');
  }
  // In dev injecteert Vite inline scripts en styles; daar geen CSP.
  if (import.meta.env.PROD) h.set('Content-Security-Policy', CSP);
  h.set('X-Content-Type-Options', 'nosniff');
  h.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  h.set('X-Frame-Options', 'DENY');
  h.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), interest-cohort=()');
  h.set('Cross-Origin-Opener-Policy', 'same-origin');
  return res;
});
