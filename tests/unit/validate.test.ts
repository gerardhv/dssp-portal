import { describe, expect, it } from 'vitest';
import { validateOffering } from '../../src/domain/offering/validate';
import type { OfferingDocument } from '../../src/domain/offering/types';
import { clone, fileContext, readJson } from '../helpers';

const example = readJson<OfferingDocument>('seed/offering-example.json');
const ctx = fileContext();
const codes = (r: ReturnType<typeof validateOffering>, severity?: string) =>
  r.issues.filter((i) => !severity || i.severity === severity).map((i) => i.code);

describe('geldige bestanden', () => {
  it.each([
    ['voorbeeldbestand', 'seed/offering-example.json'],
    ['Aanbieder B (seed)', 'seed/providers/aanbieder-b.json'],
    ['Aanbieder C (seed, Belgisch KBO-nummer)', 'seed/providers/aanbieder-c.json'],
  ])('%s is geldig zonder fouten', (_n, file) => {
    const r = validateOffering(readJson(file), ctx);
    expect(codes(r, 'error')).toEqual([]);
    expect(r.valid).toBe(true);
    expect(r.document).toBeDefined();
  });

  it('accepteert JSON als tekst', () => {
    expect(validateOffering(JSON.stringify(example), ctx).valid).toBe(true);
  });

  it('accepteert een leeg aanbod (deelnemer zonder diensten)', () => {
    const d = clone(example);
    d.capabilities = [];
    expect(validateOffering(d, ctx).valid).toBe(true);
  });

  it('accepteert een nieuwere minor-versie en onbekende velden, en meldt die als informatie', () => {
    const d = clone(example) as any;
    d.schemaVersion = '1.4';
    d.toekomstigVeld = { a: 1 };
    d.capabilities[0].nieuwKenmerk = true;
    d['@context'] = 'https://example.org/context.jsonld';
    const r = validateOffering(d, ctx);
    expect(r.valid).toBe(true);
    expect(codes(r, 'info')).toEqual(['unknown-field', 'unknown-field']);
    // Onbekende velden worden niet doorgegeven.
    expect((r.document as any).toekomstigVeld).toBeUndefined();
    expect((r.document as any).capabilities[0].nieuwKenmerk).toBeUndefined();
  });

  it('accepteert een e-mailadres als contactpunt', () => {
    const d = clone(example);
    d.provider.contact = 'info@aanbieder-a.example';
    expect(validateOffering(d, ctx).valid).toBe(true);
  });
});

describe('schemafouten', () => {
  const cases: [string, (d: any) => void][] = [
    ['ontbrekend provider-blok', (d) => delete d.provider],
    ['ontbrekende capabilities', (d) => delete d.capabilities],
    ['schemaVersion 2.0', (d) => (d.schemaVersion = '2.0')],
    ['ongeldige datum', (d) => (d.updated = '3-12-2026')],
    ['website via http', (d) => (d.provider.website = 'http://www.aanbieder-a.example')],
    ['javascript:-URL bij product', (d) => (d.capabilities[0].product.url = 'javascript:alert(1)')],
    ['data:-URL als logo', (d) => (d.provider.logoUrl = 'data:image/svg+xml;base64,PHN2Zz4=')],
    ['registrationId zonder ICD', (d) => (d.provider.registrationId = '12345678')],
    ['registrationId met driecijferige ICD', (d) => (d.provider.registrationId = '106:12345678')],
    ['oude kvkNumber in plaats van registrationId', (d) => { d.provider.kvkNumber = '12345678'; delete d.provider.registrationId; }],
    ['onbekende rol', (d) => (d.provider.roles = ['Reseller'])],
    ['geen rollen', (d) => (d.provider.roles = [])],
    ['contact is geen e-mail of https-URL', (d) => (d.provider.contact = 'bel ons')],
    ['beschrijving langer dan 600 tekens', (d) => (d.provider.description = 'x'.repeat(601))],
    ['stuurteken in beschrijving', (d) => (d.provider.description = 'a\u0007b')],
    ['lege naam', (d) => (d.provider.name = '   ')],
    ['naam met regeleinde', (d) => (d.provider.name = 'A\nB')],
    ['ongeldige maturity', (d) => (d.capabilities[0].maturity = 'Beta')],
    ['lege deliveryModel', (d) => (d.capabilities[0].deliveryModel = [])],
    ['onbekend deliveryModel', (d) => (d.capabilities[0].deliveryModel = ['On premise'])],
    ['dubbele waarde in environmentSuitability', (d) => (d.capabilities[0].environmentSuitability = ['Testbed', 'Testbed'])],
    ['servicecode in verkeerde vorm', (d) => (d.capabilities[0].serviceCode = 'p17')],
    ['service level indication langer dan 200 tekens', (d) => (d.capabilities[0].serviceLevelIndication = 'x'.repeat(201))],
    ['product zonder naam', (d) => (d.capabilities[0].product = { url: 'https://x.example' })],
    ['capabilities is geen lijst', (d) => (d.capabilities = {})],
  ];
  it.each(cases)('%s → fout', (_n, mutate) => {
    const d = clone(example);
    mutate(d);
    const r = validateOffering(d, ctx);
    expect(r.valid).toBe(false);
    expect(r.document).toBeUndefined();
    expect(codes(r, 'error')).toContain('schema');
  });

  it('meldt ongeldige JSON', () => {
    const r = validateOffering('{"schemaVersion": "1.0",', ctx);
    expect(r.valid).toBe(false);
    expect(codes(r)).toEqual(['invalid-json']);
  });

  it.each([['een lijst', []], ['een getal', 42], ['null', null]])('weigert %s als bestand', (_n, v) => {
    expect(validateOffering(v, ctx).valid).toBe(false);
  });

  it('geeft Nederlandse meldingen met een pad', () => {
    const d = clone(example);
    d.capabilities[0]!.maturity = 'Beta';
    const [issue] = validateOffering(d, ctx).issues;
    expect(issue).toMatchObject({ severity: 'error', path: '/capabilities/0/maturity' });
    expect(issue!.message).toMatch(/Ongeldige waarde\. Toegestaan: "In development"/);
  });
});

describe('controles met referentiedata', () => {
  const run = (mutate: (d: OfferingDocument) => void, c = ctx) => {
    const d = clone(example);
    mutate(d);
    return validateOffering(d, c);
  };

  it('onbekende servicecode is een fout', () => {
    const r = run((d) => (d.capabilities[0]!.serviceCode = 'P99'));
    expect(r.valid).toBe(false);
    expect(codes(r, 'error')).toEqual(['unknown-service']);
  });

  it('vervallen dienst is een waarschuwing, geen fout', () => {
    const c = fileContext();
    c.services.set('P17', { name: 'Connector and Participant Agent Runtime', status: 'withdrawn' });
    const r = run(() => {}, c);
    expect(r.valid).toBe(true);
    expect(codes(r, 'warning')).toContain('withdrawn-service');
  });

  it('afwijkende serviceName is een waarschuwing', () => {
    const r = run((d) => (d.capabilities[0]!.serviceName = 'Connector Hosting'));
    expect(r.valid).toBe(true);
    expect(codes(r, 'warning')).toEqual(['service-name-mismatch']);
  });

  it('serviceName vergelijkt hoofdletterongevoelig', () => {
    const r = run((d) => (d.capabilities[0]!.serviceName = 'connector and participant agent runtime'));
    expect(codes(r)).toEqual([]);
  });

  it('onbekende standaard is een waarschuwing "niet herkend"', () => {
    const r = run((d) => d.capabilities[0]!.supportedStandards!.push('Eigen Protocol 3000'));
    expect(r.valid).toBe(true);
    const w = r.issues.find((i) => i.code === 'unknown-standard')!;
    expect(w.severity).toBe('warning');
    expect(w.message).toMatch(/niet herkend/);
  });

  it('dubbele combinatie servicecode + productnaam is een fout', () => {
    const r = run((d) => d.capabilities.push(clone(d.capabilities[0]!)));
    expect(codes(r, 'error')).toEqual(['duplicate-capability']);
  });

  it('dezelfde dienst met een ander product is toegestaan', () => {
    const r = run((d) => d.capabilities.push({ ...clone(d.capabilities[0]!), product: { name: 'Ander product' } }));
    expect(r.valid).toBe(true);
  });

  it('dezelfde dienst twee keer zonder productnaam is een fout', () => {
    const r = run((d) => d.capabilities.push(clone(d.capabilities[1]!)));
    expect(codes(r, 'error')).toEqual(['duplicate-capability']);
  });

  it('KvK-nummer met verkeerd aantal cijfers is een fout', () => {
    const r = run((d) => (d.provider.registrationId = '0106:1234567'));
    expect(codes(r, 'error')).toEqual(['registration-format']);
  });

  it('onbekende ICD-code is een waarschuwing', () => {
    const r = run((d) => (d.provider.registrationId = '9999:ABC123'));
    expect(r.valid).toBe(true);
    expect(codes(r, 'warning')).toEqual(['unknown-scheme']);
  });

  it('registratie die niet bij de deelnemer hoort is een fout', () => {
    const r = run(() => {}, fileContext('0106:00000002'));
    expect(codes(r, 'error')).toEqual(['registration-mismatch']);
  });

  it('registratie die wel bij de deelnemer hoort is in orde', () => {
    expect(run(() => {}, fileContext('0106:00000001')).valid).toBe(true);
  });

  it('prijs in vrije tekst geeft een waarschuwing', () => {
    const r = run((d) => {
      d.capabilities[0]!.description = 'Vanaf € 250 per maand, 10% korting voor leden.';
      d.provider.description = 'Scherpe tarieven.';
    });
    expect(r.valid).toBe(true);
    expect(codes(r, 'warning')).toEqual(['possible-price', 'possible-price']);
  });

  it('meldt schemafouten én inhoudelijke fouten in één keer', () => {
    const r = run((d) => {
      d.capabilities[0]!.maturity = 'Beta';
      d.capabilities[1]!.serviceCode = 'P99';
    });
    expect(codes(r, 'error').sort()).toEqual(['schema', 'unknown-service']);
  });
});
