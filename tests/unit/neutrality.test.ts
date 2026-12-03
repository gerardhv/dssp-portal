import { describe, expect, it } from 'vitest';
import { looksLikePrice } from '../../src/domain/neutrality/prices';
import { byName, compareNames } from '../../src/domain/neutrality/sort';
import { describePath } from '../../src/lib/issues';
import { checkServiceModelFile, diffServiceModel, toServiceRecords } from '../../src/domain/model/parse';
import { clone, readJson } from '../helpers';

describe('prijsdetectie (eis 3)', () => {
  it.each([
    '€ 99 per maand',
    'Vanaf 500 euro',
    'EUR 1.200,-',
    '10% korting voor leden',
    'Tarieven op aanvraag',
    '$5/month',
    'Pricing on request',
    'Licentiekosten worden jaarlijks berekend',
  ])('herkent "%s"', (text) => expect(looksLikePrice(text)).toBe(true));

  it.each([
    '99,9% beschikbaarheid, reactietijd < 4 uur',
    'Ondersteunt DCAT en ODRL',
    'Kostenbesparing door hergebruik',
    'Feedback binnen één werkdag',
    '',
  ])('laat "%s" ongemoeid', (text) => expect(looksLikePrice(text)).toBe(false));
});

describe('sortering (eis 1)', () => {
  it('sorteert alfabetisch, hoofdletterongevoelig en zonder rechtsvorm', () => {
    const names = ['zeta B.V.', 'Aanbieder C BV', 'aanbieder b b.v.', 'Aanbieder A B.V.', 'Échelle GmbH'];
    expect([...names].sort(compareNames)).toEqual(['Aanbieder A B.V.', 'aanbieder b b.v.', 'Aanbieder C BV', 'Échelle GmbH', 'zeta B.V.']);
  });
  it('sorteert natuurlijk op getallen', () => {
    const list = [{ name: 'Partij 10' }, { name: 'Partij 2' }];
    expect(list.sort(byName).map((p) => p.name)).toEqual(['Partij 2', 'Partij 10']);
  });
});

describe('leesbare paden in meldingen', () => {
  const doc = { capabilities: [{ serviceCode: 'P17', supportedStandards: ['a', 'b'] }] };
  it.each([
    ['/capabilities/0/maturity', 'capabilities › regel 1 (P17) › maturity'],
    ['/capabilities/0/supportedStandards/1', 'capabilities › regel 1 (P17) › supportedStandards › nr. 2'],
    ['/provider/name', 'provider › name'],
    ['/', 'bestand'],
  ])('%s', (p, expected) => expect(describePath(p, doc)).toBe(expected));
});

describe('services model inlezen', () => {
  const model = readJson('data/data-space-services.json');

  it('het meegeleverde bestand is geldig en bevat 44 diensten', () => {
    const { file, errors } = checkServiceModelFile(model);
    expect(errors).toEqual([]);
    expect(file!.services).toHaveLength(44);
    expect(file!.categories.map((c) => c.key)).toEqual(['federation', 'participant-agent', 'value-creation']);
  });

  it('weigert een bestand met dubbele codes of een onbekende categorie', () => {
    const m = clone(model);
    m.services.push(clone(m.services[0]));
    m.services[1].category = 'Bestaat niet';
    const { errors } = checkServiceModelFile(m);
    expect(errors.join('\n')).toMatch(/dubbel/);
    expect(errors.join('\n')).toMatch(/onbekende categorie/);
  });

  it('weigert afwijkende keuzelijsten (daarvoor is een nieuwe schemaversie nodig)', () => {
    const m = clone(model);
    m.enums.maturity.push('Retired');
    expect(checkServiceModelFile(m).errors.join()).toMatch(/schemaversie/);
  });

  it('herkent hernoemde, gewijzigde, vervallen en nieuwe diensten', () => {
    const current = toServiceRecords(model);
    const m = clone(model);
    m.services = m.services.filter((s: any) => s.code !== 'F23');
    m.services.find((s: any) => s.code === 'P17').name = 'Connector Runtime';
    m.services.find((s: any) => s.code === 'P1').definition += ' Extra.';
    m.services.push({ ...clone(m.services[0]), code: 'F24', name: 'Nieuwe dienst' });
    const diff = diffServiceModel(current, toServiceRecords(m), [], m.standards.map((s: any) => s.name));
    expect(diff.withdrawn).toEqual(['F23']);
    expect(diff.renamed).toEqual([{ code: 'P17', from: 'Connector and Participant Agent Runtime', to: 'Connector Runtime' }]);
    expect(diff.changed).toEqual([{ code: 'P1', fields: ['definition'] }]);
    expect(diff.added).toEqual(['F24']);
  });
});
