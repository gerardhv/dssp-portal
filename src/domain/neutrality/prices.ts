/**
 * Herkent tekst die op een prijs, tarief of korting lijkt. Prijzen horen niet in de catalogus
 * (MoU; eis 3). Dit geeft alleen een waarschuwing: de detectie kan vals-positief zijn.
 */
const PRICE_PATTERNS: RegExp[] = [
  /€/,
  /\$\s?\d/,
  /£\s?\d/,
  /\b\d[\d.,]*\s?(eur|euro|euros|usd|k€)\b/i,
  /\b(eur|euro)\s?\d/i,
  /\bper\s+(maand|jaar|kwartaal|uur|dag|gebruiker|month|year|hour|day|user|seat)\b/i,
  /\/\s?(maand|mnd|jaar|jr|month|mo|year|yr)\b/i,
  // Ook samenstellingen: "licentiekosten", "abonnementsprijs", "instaptarief", "ledenkorting".
  /\b\p{L}*(prijs|prijzen|tarief|tarieven|korting|kortingen|kosten)\b/iu,
  /\b(gratis|kosteloos)\b/i,
  /\b(price|prices|pricing|discount|fee|fees|free of charge|cost|costs)\b/i,
];

export function looksLikePrice(text: string | undefined | null): boolean {
  if (!text) return false;
  return PRICE_PATTERNS.some((re) => re.test(text));
}
