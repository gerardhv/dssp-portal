/**
 * Contrast (WCAG 2.2, 1.4.3 en 1.4.11) van de kleurparen die de stylesheet gebruikt.
 * De waarden worden uit src/styles/global.css gelezen, zodat een kleurwijziging hier opvalt.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(path.resolve(__dirname, '../../src/styles/global.css'), 'utf8');
const vars = Object.fromEntries([...css.matchAll(/--([a-z-]+):\s*(#[0-9a-f]{3,6})/gi)].map((m) => [m[1]!, m[2]!.toLowerCase()]));
const v = (name: string) => {
  const c = vars[name];
  if (!c) throw new Error(`--${name} niet gevonden`);
  return c;
};

function luminance(hex: string): number {
  const h = hex.length === 4 ? hex.slice(1).split('').map((c) => c + c).join('') : hex.slice(1);
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}
function contrast(a: string, b: string): number {
  const [l1, l2] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l1! + 0.05) / (l2! + 0.05);
}

/** Tekst: 4,5:1. Grafische onderdelen en randen van invoervelden: 3:1. */
const TEXT: [string, string, string][] = [
  ['lopende tekst op wit', v('text'), v('white')],
  ['lopende tekst op licht vlak', v('text'), v('surface')],
  ['koppen op wit', v('navy'), v('white')],
  ['links op wit', v('blue'), v('white')],
  ['links op licht vlak (portaalbalk, tabelkop)', v('blue'), v('surface')],
  ['link-hover op wit', v('blue-dark'), v('white')],
  ['secundaire tekst op wit', v('muted'), v('white')],
  ['secundaire tekst op licht vlak', v('muted'), v('surface')],
  ['groene tekst op wit', v('green-text'), v('white')],
  ['witte tekst op blauw (knoppen, codebadges)', v('white'), v('blue')],
  ['witte tekst op marine (codebadges, voettekst)', v('white'), v('navy')],
  ['marine tekst op groen (codebadges)', v('navy'), v('green')],
  ['witte knoptekst op rood (beëindigen)', v('white'), v('error-line')],
  ['voettekst-hover op marine', '#d9dcf7', v('navy')],
  ['melding ok', '#1d5631', '#ecf7ef'],
  ['melding waarschuwing', '#6b4a00', v('warning-bg')],
  ['melding fout', '#7d1a14', v('error-bg')],
  ['veldfout op wit', v('error-line'), v('white')],
  ['code op licht vlak', v('text-strong'), v('surface')],
];
const GRAPHIC: [string, string, string][] = [
  ['focusring op wit', v('blue'), v('white')],
  ['rand van invoerveld op wit', v('input-line'), v('white')],
  ['categorie-accent marine', v('navy'), v('white')],
  ['categorie-accent blauw', v('blue'), v('white')],
  ['categorie-accent groen', v('green'), v('white')],
];

describe('contrast van tekst (minimaal 4,5:1)', () => {
  for (const [name, fg, bg] of TEXT) it(`${name}: ${fg} op ${bg}`, () => expect(contrast(fg, bg)).toBeGreaterThanOrEqual(4.5));
});

describe('contrast van grafische onderdelen (minimaal 3:1)', () => {
  for (const [name, fg, bg] of GRAPHIC) it(`${name}: ${fg} op ${bg}`, () => expect(contrast(fg, bg)).toBeGreaterThanOrEqual(3));
});

describe('regels in de stylesheet', () => {
  it('invoervelden gebruiken de donkere rand, niet de decoratieve lijnkleur', () => {
    const formRules = [...css.matchAll(/^([^{}\n]*\b(?:input|textarea|select)\b[^{}]*)\{([^}]*)\}/gm)].filter((m) => /border:/.test(m[2]!));
    expect(formRules.length).toBeGreaterThan(0);
    for (const m of formRules) expect(m[2], m[1]).not.toContain('var(--line-strong)');
  });
  it('linkkleuren in koppen overschrijven de tekstkleur van codebadges niet', () => {
    const rules = [...css.matchAll(/^([^{}\n]*\bh[1-6] a\b[^{}]*)\{[^}]*\bcolor:/gm)].map((m) => m[1]!);
    expect(rules.length).toBeGreaterThan(0);
    for (const r of rules) expect(r, r).toContain(':not(.code-badge)');
  });
  it('vakjes en rondjes zijn minimaal 24 px (1,5rem)', () => {
    expect(css).toMatch(/input\[type='checkbox'\], input\[type='radio'\] \{[^}]*width: 1\.5rem; height: 1\.5rem/);
  });
  it('scrollkaders van tabellen houden verborgen kolomkoppen binnen (geen horizontaal scrollen op 320 px)', () => {
    expect(css).toMatch(/\.table-wrap \{ position: relative; overflow-x: auto;/);
  });
  it('groen is te licht voor tekst en wordt daarvoor ook niet gebruikt', () => {
    expect(contrast(v('green'), v('white'))).toBeLessThan(4.5);
    expect(css).not.toMatch(/(^|[^-])color:\s*var\(--green\)/m);
  });
});
