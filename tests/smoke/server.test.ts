/**
 * Rooktest tegen een draaiende server (productiebuild), bijv. de Docker-container:
 *   SMOKE_URL=http://localhost:4400 npx vitest run tests/smoke
 * Zonder SMOKE_URL wordt deze test overgeslagen. Met SMOKE_LOGIN_LINK (uit npm run admin:login-link)
 * wordt ook de volledige inlogflow doorlopen.
 */
import { describe, expect, it } from 'vitest';

const BASE = process.env.SMOKE_URL;
const get = (path: string, init?: RequestInit) => fetch(`${BASE}${path}`, { redirect: 'manual', ...init });

describe.skipIf(!BASE)('productieserver', () => {
  const publicPages = ['/', '/diensten', '/diensten/P17', '/aanbieders', '/aanbieders/aanbieder-a', '/matrix', '/zoeken?q=dcat', '/over', '/mou', '/ontwikkelaars', '/ontwikkelaars/specificatie', '/ontwikkelaars/validator'];

  it.each(publicPages)('%s: 200, strikte CSP, geen cookies', async (path) => {
    const r = await get(path);
    expect(r.status).toBe(200);
    expect(r.headers.get('set-cookie')).toBeNull();
    const csp = r.headers.get('content-security-policy') ?? '';
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
    const html = await r.text();
    // Geen externe scripts, stylesheets of fonts.
    expect(html).not.toMatch(/<script[^>]+src="https?:\/\//);
    expect(html).not.toMatch(/<link[^>]+href="https?:\/\/[^"]+"[^>]*rel="stylesheet"|rel="stylesheet"[^>]+href="https?:\/\//);
    expect(html).not.toMatch(/fonts\.(googleapis|gstatic)\.com/);
    // Geen inline <style>: anders zou de CSP het blokkeren.
    expect(html).not.toMatch(/<style[\s>]/);
  });

  it.each(['/diensten/X99', '/aanbieders/bestaat-niet', '/bestaat-niet'])('%s geeft 404', async (path) => {
    const r = await get(path);
    expect(r.status).toBe(404);
    expect(await r.text()).toContain('Pagina niet gevonden');
  });

  it('open endpoints: 200, CORS en licentie', async () => {
    for (const path of ['/catalogue.json', '/services.json', '/schema/offering/v1.json', '/examples/offering.json']) {
      const r = await get(path);
      expect(r.status, path).toBe(200);
      expect(r.headers.get('access-control-allow-origin'), path).toBe('*');
      expect(r.headers.get('link'), path).toContain('licenses/by/4.0');
      expect(r.headers.get('set-cookie'), path).toBeNull();
    }
    const cat = await (await get('/catalogue.json')).json();
    expect(cat.providers.map((p: any) => p.slug)).toEqual(['aanbieder-a', 'aanbieder-b', 'aanbieder-c']);
  });

  it('ETag geeft 304 bij ongewijzigde inhoud', async () => {
    const first = await get('/schema/offering/v1.json');
    const etag = first.headers.get('etag')!;
    const second = await get('/schema/offering/v1.json', { headers: { 'If-None-Match': etag } });
    expect(second.status).toBe(304);
  });

  it('formulier-POST van een ander domein wordt geweigerd (CSRF)', async () => {
    const body = new URLSearchParams({ document: '{}' });
    const foreign = await get('/ontwikkelaars/validator', { method: 'POST', body, headers: { Origin: 'https://evil.example', 'Content-Type': 'application/x-www-form-urlencoded' } });
    expect(foreign.status).toBe(403);
    const own = await get('/ontwikkelaars/validator', { method: 'POST', body, headers: { Origin: BASE!, 'Content-Type': 'application/x-www-form-urlencoded' } });
    expect(own.status).toBe(200);
    expect(await own.text()).toContain('ongeldig');
  });

  it('logo komt van het eigen domein als WebP', async () => {
    const html = await (await get('/aanbieders')).text();
    const src = /src="(\/logos\/aanbieder-a-[a-z0-9]+\.webp)"/.exec(html)?.[1];
    expect(src).toBeDefined();
    const r = await get(src!);
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('image/webp');
  });

  it('healthz', async () => {
    expect((await get('/healthz')).status).toBe(200);
  });

  it('portaal zonder sessie: doorverwijzing naar inloggen, niet in cache, geen cookie', async () => {
    const r = await get('/portaal/aanbod');
    expect(r.status).toBe(303);
    expect(r.headers.get('location')).toBe('/portaal/inloggen');
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(r.headers.get('set-cookie')).toBeNull();
  });

  it('inloglink aanvragen: zelfde antwoord voor elk adres, geen cookie', async () => {
    const ask = async (email: string) => {
      const r = await get('/portaal/inloggen', { method: 'POST', body: new URLSearchParams({ email }), headers: { Origin: BASE!, 'Content-Type': 'application/x-www-form-urlencoded' } });
      expect(r.headers.get('set-cookie')).toBeNull();
      return (await r.text()).replace(/value="[^"]*"/g, '');
    };
    const a = await ask('demo@aanbieder-c.example');
    const b = await ask('onbekend@elders.example');
    expect(a).toBe(b);
    expect(a).toContain('Als dit adres bij een deelnemer hoort');
  });

  it.skipIf(!process.env.SMOKE_LOGIN_LINK)('volledige inlogflow met sessiecookie', async () => {
    const link = new URL(process.env.SMOKE_LOGIN_LINK!);
    const token = link.searchParams.get('token')!;
    // Openen verbruikt de link niet (virusscanners).
    expect(await (await get(`/portaal/inloggen/bevestigen?token=${token}`)).text()).toContain('type="submit"');
    const login = await get('/portaal/inloggen/bevestigen', { method: 'POST', body: new URLSearchParams({ token }), headers: { Origin: BASE!, 'Content-Type': 'application/x-www-form-urlencoded' } });
    expect(login.status).toBe(303);
    const setCookie = login.headers.get('set-cookie')!;
    expect(setCookie).toMatch(/^dssp_sessie=[A-Za-z0-9_-]{40,};/);
    expect(setCookie).toContain('Path=/portaal');
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/Secure/i);
    expect(setCookie).toMatch(/SameSite=Lax/i);
    const cookie = setCookie.split(';')[0]!;

    const dash = await get('/portaal', { headers: { Cookie: cookie } });
    expect(dash.status).toBe(200);
    expect(await dash.text()).toContain('Uitloggen');

    // Tweede keer dezelfde link: verbruikt.
    const again = await get('/portaal/inloggen/bevestigen', { method: 'POST', body: new URLSearchParams({ token }), headers: { Origin: BASE!, 'Content-Type': 'application/x-www-form-urlencoded' } });
    expect(await again.text()).toContain('verlopen of al gebruikt');

    const out = await get('/portaal/uitloggen', { method: 'POST', headers: { Cookie: cookie, Origin: BASE! } });
    expect(out.status).toBe(303);
    expect((await get('/portaal', { headers: { Cookie: cookie } })).status).toBe(303);
  });
});
