import { createHash } from 'node:crypto';
import { LICENSE } from './routes';

/**
 * Antwoord voor de open endpoints: openbaar, CORS open, licentie in header en inhoud, ETag.
 */
export function openJson(request: Request, body: unknown, init: { status?: number; maxAge?: number } = {}): Response {
  const json = JSON.stringify(body, null, 2);
  const etag = `"${createHash('sha256').update(json).digest('base64url').slice(0, 27)}"`;
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    'Access-Control-Expose-Headers': 'ETag, Link',
    'Cache-Control': `public, max-age=${init.maxAge ?? 300}`,
    ETag: etag,
    Link: `<${LICENSE.url}>; rel="license"`,
    'X-Content-Type-Options': 'nosniff',
  });
  if (request.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers });
  return new Response(json, { status: init.status ?? 200, headers });
}

export function openOptions(): Response {
  return new Response(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
      'Access-Control-Allow-Headers': 'If-None-Match',
      'Access-Control-Max-Age': '86400',
    },
  });
}

export const licenseBlock = { id: LICENSE.id, name: LICENSE.name, url: LICENSE.url, attribution: LICENSE.attribution };
