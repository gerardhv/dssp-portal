import { describe, expect, it } from 'vitest';
import { domainMatches, parseJsonLimited, registrableDomain } from '../../src/domain/domains';

describe('registrableDomain (Public Suffix List)', () => {
  it('neemt het registreerbare domein', () => {
    expect(registrableDomain('www.aanbieder-a.example')).toBe('aanbieder-a.example');
    expect(registrableDomain('data.voorbeeld.nl')).toBe('voorbeeld.nl');
    expect(registrableDomain('a.b.voorbeeld.co.uk')).toBe('voorbeeld.co.uk');
  });
  it('behandelt private suffixen (github.io) als publiek suffix', () => {
    expect(registrableDomain('aanbieder.github.io')).toBe('aanbieder.github.io');
  });
});

describe('domainMatches', () => {
  it('staat het domein zelf en subdomeinen toe', () => {
    expect(domainMatches('https://aanbieder-a.example/x.json', 'aanbieder-a.example')).toBe(true);
    expect(domainMatches('https://www.aanbieder-a.example/x.json', 'aanbieder-a.example')).toBe(true);
    expect(domainMatches('https://data.WWW.Aanbieder-A.example/x.json', 'aanbieder-a.example')).toBe(true);
  });
  it('weigert een ander domein, ook als het erop lijkt', () => {
    expect(domainMatches('https://aanbieder-a.example.evil.example/x.json', 'aanbieder-a.example')).toBe(false);
    expect(domainMatches('https://evilaanbieder-a.example/x.json', 'aanbieder-a.example')).toBe(false);
    expect(domainMatches('https://cdn.example.net/aanbieder-a.example.json', 'aanbieder-a.example')).toBe(false);
  });
  it('ziet twee github.io-sites als verschillend', () => {
    expect(domainMatches('https://ander.github.io/x.json', 'aanbieder.github.io')).toBe(false);
  });
  it('geeft false bij een ongeldige URL', () => {
    expect(domainMatches('geen url', 'aanbieder-a.example')).toBe(false);
  });
});

describe('parseJsonLimited', () => {
  it('parset gewone JSON, ook met haken en escapes in strings', () => {
    expect(parseJsonLimited('{"a":"[[[{\\"}","b":[1,2]}')).toEqual({ a: '[[[{"}', b: [1, 2] });
  });
  it('weigert te diep geneste structuren', () => {
    expect(() => parseJsonLimited('['.repeat(40) + ']'.repeat(40))).toThrow(/genest/);
    expect(parseJsonLimited('['.repeat(10) + ']'.repeat(10), 32)).toBeDefined();
  });
  it('gooit bij ongeldige JSON', () => {
    expect(() => parseJsonLimited('{"a":')).toThrow();
  });
});
