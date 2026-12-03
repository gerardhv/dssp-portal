import { defineMiddleware } from 'astro:middleware';
import { baseUrl } from './lib/routes';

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
  const res = isAllowedOrigin(ctx.request, ctx.site)
    ? await next()
    : new Response('Verzoek geweigerd: formulier verstuurd vanaf een ander domein.', {
        status: 403,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      });
  const h = res.headers;
  // In dev injecteert Vite inline scripts en styles; daar geen CSP.
  if (import.meta.env.PROD) h.set('Content-Security-Policy', CSP);
  h.set('X-Content-Type-Options', 'nosniff');
  h.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  h.set('X-Frame-Options', 'DENY');
  h.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), interest-cohort=()');
  h.set('Cross-Origin-Opener-Policy', 'same-origin');
  return res;
});
