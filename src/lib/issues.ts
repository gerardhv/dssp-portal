import type { ValidationIssue } from '../domain/offering/types';

/** Maakt van een JSON-pointer een leesbare plaatsaanduiding, bijv. "capabilities[1] (P17) › maturity". */
export function describePath(path: string, doc: unknown): string {
  if (!path || path === '/') return 'bestand';
  const parts = path.split('/').slice(1).map((p) => p.replace(/~1/g, '/').replace(/~0/g, '~'));
  const out: string[] = [];
  let node: unknown = doc;
  for (const part of parts) {
    const isIndex = /^\d+$/.test(part);
    const next = node && typeof node === 'object' ? (node as Record<string, unknown>)[part] : undefined;
    if (isIndex && out.length) {
      // Mensen tellen vanaf 1: "capabilities › regel 1 (P17)".
      const code = next && typeof next === 'object' ? (next as { serviceCode?: unknown }).serviceCode : undefined;
      const n = Number(part) + 1;
      out.push(out.at(-1) === 'capabilities' ? `regel ${n}${typeof code === 'string' ? ` (${code})` : ''}` : `nr. ${n}`);
    } else out.push(part);
    node = next;
  }
  return out.join(' › ');
}

export function groupIssues(issues: ValidationIssue[]) {
  return {
    errors: issues.filter((i) => i.severity === 'error'),
    warnings: issues.filter((i) => i.severity === 'warning'),
    infos: issues.filter((i) => i.severity === 'info'),
  };
}

/**
 * Verdeelt meldingen over formuliervelden. `prefix` is het deel van het document dat het formulier
 * bewerkt (bijv. "/provider" of "/capabilities/2"); de sleutel is het eerste padsegment daarna
 * ("" voor meldingen over het geheel).
 */
export function fieldIssues(issues: ValidationIssue[], prefix: string): Record<string, ValidationIssue[]> {
  const out: Record<string, ValidationIssue[]> = {};
  for (const i of issues) {
    if (i.path !== prefix && !i.path.startsWith(`${prefix}/`)) continue;
    const field = i.path.slice(prefix.length + 1).split('/')[0] ?? '';
    (out[field] ??= []).push(i);
  }
  return out;
}
