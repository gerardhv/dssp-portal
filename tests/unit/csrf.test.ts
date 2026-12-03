import { afterEach, describe, expect, it } from 'vitest';
import { isAllowedOrigin } from '../../src/middleware';

const post = (url: string, headers: Record<string, string> = {}) => new Request(url, { method: 'POST', headers });

describe('CSRF-controle (origin)', () => {
  afterEach(() => {
    delete process.env.PUBLIC_BASE_URL;
  });

  it('laat GET altijd door', () => {
    expect(isAllowedOrigin(new Request('http://x.example/', { headers: { origin: 'https://evil.example' } }), undefined)).toBe(true);
  });

  it('accepteert een POST van de origin van het verzoek', () => {
    expect(isAllowedOrigin(post('http://localhost:4321/v', { origin: 'http://localhost:4321' }), undefined)).toBe(true);
  });

  it('accepteert achter een proxy de geconfigureerde PUBLIC_BASE_URL', () => {
    process.env.PUBLIC_BASE_URL = 'https://dssp.coe-dsc.nl';
    expect(isAllowedOrigin(post('http://localhost:4321/v', { origin: 'https://dssp.coe-dsc.nl' }), undefined)).toBe(true);
  });

  it('weigert een POST van een ander domein', () => {
    process.env.PUBLIC_BASE_URL = 'https://dssp.coe-dsc.nl';
    expect(isAllowedOrigin(post('http://localhost:4321/v', { origin: 'https://evil.example' }), undefined)).toBe(false);
  });

  it('weigert zonder Origin als de browser cross-site meldt', () => {
    expect(isAllowedOrigin(post('http://localhost:4321/v', { 'sec-fetch-site': 'cross-site' }), undefined)).toBe(false);
    expect(isAllowedOrigin(post('http://localhost:4321/v'), undefined)).toBe(true);
  });
});
