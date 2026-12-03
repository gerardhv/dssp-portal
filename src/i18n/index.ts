import { nl } from './nl';

/** Later uit te breiden met 'en'. */
export type Locale = 'nl';
export const t = nl;

const dateFmt = new Intl.DateTimeFormat('nl-NL', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Amsterdam' });

export function formatDate(d: Date | string | null | undefined): string {
  if (!d) return t.fields.none;
  const date = typeof d === 'string' ? new Date(d.length === 10 ? `${d}T12:00:00Z` : d) : d;
  return dateFmt.format(date);
}

const dateTimeFmt = new Intl.DateTimeFormat('nl-NL', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Amsterdam' });

export function formatDateTime(d: Date | null | undefined): string {
  return d ? dateTimeFmt.format(d) : t.fields.none;
}

export function isoDate(d: Date | string | null | undefined): string | undefined {
  if (!d) return undefined;
  return (typeof d === 'string' ? d : d.toISOString()).slice(0, 10);
}

export function roleLabel(role: string): string {
  return t.roles[role] ?? role;
}

export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k] ?? ''));
}
