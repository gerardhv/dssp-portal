import { getDomain } from 'tldts';

/**
 * Registreerbaar domein volgens de Public Suffix List, inclusief "private" suffixen zoals
 * github.io, zodat twee verschillende github.io-sites niet als hetzelfde domein gelden.
 */
export function registrableDomain(host: string): string {
  const h = host.toLowerCase().replace(/\.$/, '');
  return getDomain(h, { allowPrivateDomains: true }) ?? h;
}

/**
 * Hoort de URL bij het domein dat bij de registratie is vastgelegd? Subdomeinen zijn toegestaan
 * (www., data., …). Wijkt het af, dan moet de beheerder de URL goedkeuren (PLAN.md §6, punt 8).
 */
export function domainMatches(url: string, registeredDomain: string): boolean {
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    return false;
  }
  return registrableDomain(host) === registrableDomain(registeredDomain);
}

/** Begrenzde JSON.parse: weigert extreem diep geneste structuren (PLAN.md §6, punt 9). */
export function parseJsonLimited(text: string, maxDepth = 32): unknown {
  // Snelle controle op de tekst zelf, vóór het parsen; strings worden overgeslagen.
  let depth = 0;
  let inString = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === '\\') i++;
      else if (c === '"') inString = false;
    } else if (c === '"') inString = true;
    else if (c === '{' || c === '[') {
      if (++depth > maxDepth) throw new Error(`Het bestand is dieper genest dan ${maxDepth} niveaus.`);
    } else if (c === '}' || c === ']') depth--;
  }
  return JSON.parse(text);
}
