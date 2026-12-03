import { describe, expect, it } from 'vitest';
import { checkUrl, isPublicAddress, resolvePublic, safeFetch, type LookupAll } from '../../src/server/net/safe-fetch';

const fake = (...addresses: string[]): LookupAll => async () => addresses.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));

describe('isPublicAddress', () => {
  it.each(['8.8.8.8', '145.100.1.1', '2606:4700::1111', '2a00:1450:4001::1'])('%s is publiek', (a) => {
    expect(isPublicAddress(a)).toBe(true);
  });
  it.each([
    ['127.0.0.1', 'loopback'],
    ['10.1.2.3', 'privé'],
    ['172.16.0.1', 'privé'],
    ['192.168.1.1', 'privé'],
    ['169.254.169.254', 'link-local (cloud-metadata)'],
    ['100.64.0.1', 'CGNAT'],
    ['0.0.0.0', 'unspecified'],
    ['198.18.0.1', 'benchmark'],
    ['224.0.0.1', 'multicast'],
    ['255.255.255.255', 'broadcast'],
    ['::1', 'IPv6 loopback'],
    ['::', 'IPv6 unspecified'],
    ['fc00::1', 'ULA'],
    ['fe80::1', 'IPv6 link-local'],
    ['::ffff:10.0.0.1', 'IPv4-mapped privé'],
    ['::ffff:127.0.0.1', 'IPv4-mapped loopback'],
    ['64:ff9b::a00:1', 'NAT64'],
    ['2002:a00:1::', '6to4'],
    ['2001::1', 'Teredo'],
    ['niet-een-adres', 'ongeldig'],
  ])('%s (%s) is geblokkeerd', (a) => {
    expect(isPublicAddress(a)).toBe(false);
  });
  it('IPv4-mapped publiek adres is toegestaan', () => {
    expect(isPublicAddress('::ffff:8.8.8.8')).toBe(true);
  });
});

describe('checkUrl', () => {
  it('accepteert een gewone https-URL', () => {
    expect(checkUrl('https://www.example.com/.well-known/data-space-offering.json').hostname).toBe('www.example.com');
  });
  it.each([
    ['http://www.example.com/x.json', 'scheme'],
    ['file:///etc/passwd', 'scheme'],
    ['ftp://example.com/x', 'scheme'],
    ['https://www.example.com:8443/x.json', 'port'],
    ['https://user:pw@www.example.com/x.json', 'credentials'],
    ['https://127.0.0.1/x.json', 'blocked-address'],
    ['https://[::1]/x.json', 'blocked-address'],
    ['https://169.254.169.254/latest/meta-data', 'blocked-address'],
    ['https://localhost/x.json', 'blocked-address'],
    ['https://intranet/x.json', 'blocked-address'],
    ['geen url', 'invalid-url'],
  ])('%s → %s', (url, code) => {
    expect(() => checkUrl(url)).toThrow(expect.objectContaining({ code }));
  });
});

describe('resolvePublic (toetsing in de connect-stap)', () => {
  it('laat een publiek adres door', async () => {
    expect((await resolvePublic('www.example.com', fake('93.184.216.34'))).address).toBe('93.184.216.34');
  });
  it('weigert een naam die naar een privé-adres wijst', async () => {
    await expect(resolvePublic('intern.example.com', fake('10.0.0.5'))).rejects.toMatchObject({ code: 'blocked-address' });
  });
  it('weigert als één van meerdere adressen niet publiek is', async () => {
    await expect(resolvePublic('mix.example.com', fake('93.184.216.34', '127.0.0.1'))).rejects.toMatchObject({ code: 'blocked-address' });
  });
  it('weigert een IPv6-naam naar ULA', async () => {
    await expect(resolvePublic('v6.example.com', fake('fd12::1'))).rejects.toMatchObject({ code: 'blocked-address' });
  });
  it('meldt een onbekende naam', async () => {
    await expect(resolvePublic('bestaat-niet.example', async () => { throw new Error('ENOTFOUND'); })).rejects.toMatchObject({ code: 'dns' });
  });
});

describe('safeFetch', () => {
  it('verbindt niet met een naam die naar een privé-adres wijst (ook niet na rebinding)', async () => {
    let calls = 0;
    // Eerste antwoord publiek, daarna privé: de connect-stap gebruikt het eigen, getoetste antwoord.
    const rebinding: LookupAll = async () => [{ address: calls++ === 0 ? '10.0.0.5' : '93.184.216.34', family: 4 }];
    const r = await safeFetch('https://rebind.example.com/x.json', { accept: 'json', lookupAll: rebinding, timeoutMs: 3000 });
    expect(r).toMatchObject({ ok: false, code: 'blocked-address' });
  });
  it('weigert http zonder verbinding te maken', async () => {
    let looked = false;
    const r = await safeFetch('http://www.example.com/x.json', { accept: 'json', lookupAll: async () => { looked = true; return []; } });
    expect(r).toMatchObject({ ok: false, code: 'scheme' });
    expect(looked).toBe(false);
  });
});
