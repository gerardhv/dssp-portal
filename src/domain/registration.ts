/**
 * Organisatie-identificatie volgens ISO/IEC 6523: "{ICD}:{identifier}".
 * NALOPEN: lijst uitbreiden zodra deelnemers uit andere landen/registers zich melden.
 */
export interface RegistrationScheme {
  icd: string;
  label: string;
  name: string;
  country: string | null;
  pattern: string | null;
}

export const DEFAULT_SCHEMES: RegistrationScheme[] = [
  { icd: '0106', label: 'KvK', name: 'Kamer van Koophandel (Nederland)', country: 'NL', pattern: '^[0-9]{8}$' },
  { icd: '0190', label: 'OIN', name: 'Organisatie-identificatienummer (Nederland)', country: 'NL', pattern: '^[0-9]{20}$' },
  { icd: '0208', label: 'KBO', name: 'Kruispuntbank van Ondernemingen (België)', country: 'BE', pattern: '^[0-9]{10}$' },
];

export const REGISTRATION_ID_PATTERN = /^([0-9]{4}):([A-Za-z0-9][A-Za-z0-9.\-_/]{0,49})$/;

export function parseRegistrationId(value: string): { icd: string; identifier: string } | null {
  const m = REGISTRATION_ID_PATTERN.exec(value);
  return m ? { icd: m[1]!, identifier: m[2]! } : null;
}

export function formatRegistrationId(icd: string, identifier: string): string {
  return `${icd}:${identifier}`;
}

/** Leesbare vorm voor het openbare profiel, bijv. "KvK 12345678". */
export function displayRegistration(icd: string, identifier: string, schemes: Map<string, RegistrationScheme>): string {
  const s = schemes.get(icd);
  return s ? `${s.label} ${identifier}` : `${icd}:${identifier}`;
}
