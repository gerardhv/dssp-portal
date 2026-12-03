import Ajv2020Import from 'ajv/dist/2020.js';
import addFormatsImport from 'ajv-formats';
import type { ErrorObject, ValidateFunction } from 'ajv';
import schema from './offering-v1.schema.json';
import { looksLikePrice } from '../neutrality/prices';
import { parseRegistrationId } from '../registration';
import type {
  OfferingCapability,
  OfferingDocument,
  ValidationContext,
  ValidationIssue,
  ValidationResult,
} from './types';

// CommonJS/ESM-interop: afhankelijk van de bundler komt de klasse als default of als module binnen.
type AjvCtor = typeof import('ajv/dist/2020.js').default;
const Ajv2020 = ((Ajv2020Import as unknown as { default?: AjvCtor }).default ?? Ajv2020Import) as AjvCtor;
type AddFormats = typeof import('ajv-formats').default;
const addFormats = ((addFormatsImport as unknown as { default?: AddFormats }).default ?? addFormatsImport) as AddFormats;

let compiled: ValidateFunction | undefined;
function schemaValidator(): ValidateFunction {
  if (!compiled) {
    const ajv = new Ajv2020({ allErrors: true, strict: true, strictRequired: false });
    addFormats(ajv);
    compiled = ajv.compile(schema);
  }
  return compiled;
}

export const offeringSchema = schema;

// --- Onbekende velden --------------------------------------------------------

const KNOWN = {
  root: new Set(['$schema', '@context', 'schemaVersion', 'updated', 'provider', 'capabilities']),
  provider: new Set(Object.keys(schema.$defs.provider.properties)),
  capability: new Set(Object.keys(schema.$defs.capability.properties)),
  product: new Set(Object.keys(schema.$defs.capability.properties.product.properties)),
};

function unknownFields(doc: Record<string, unknown>): ValidationIssue[] {
  const out: ValidationIssue[] = [];
  const check = (obj: unknown, known: Set<string>, base: string) => {
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return;
    for (const k of Object.keys(obj)) {
      if (!known.has(k)) {
        out.push({
          severity: 'info',
          code: 'unknown-field',
          path: `${base}/${escapePointer(k)}`,
          message: `Onbekend veld "${k}" wordt genegeerd. Controleer of de naam goed gespeld is.`,
        });
      }
    }
  };
  check(doc, KNOWN.root, '');
  check(doc.provider, KNOWN.provider, '/provider');
  if (Array.isArray(doc.capabilities)) {
    doc.capabilities.forEach((c, i) => {
      check(c, KNOWN.capability, `/capabilities/${i}`);
      if (c && typeof c === 'object') check((c as Record<string, unknown>).product, KNOWN.product, `/capabilities/${i}/product`);
    });
  }
  return out;
}

const escapePointer = (s: string) => s.replace(/~/g, '~0').replace(/\//g, '~1');

// --- Ajv-fouten naar leesbare Nederlandse meldingen -------------------------

function lastSegment(path: string): string {
  return path.split('/').pop() ?? '';
}

function patternMessage(e: ErrorObject): string {
  const field = lastSegment(e.instancePath);
  const ref = e.schemaPath;
  if (ref.includes('httpsUrl') || ['website', 'url', 'logoUrl'].includes(field)) return 'Moet een URL zijn die begint met https://.';
  if (field === 'registrationId') return 'Moet de vorm {ICD}:{identifier} hebben, bijvoorbeeld 0106:12345678 voor een KvK-nummer.';
  if (field === 'serviceCode') return 'Moet een servicecode zijn, zoals F1, P17 of V3.';
  if (field === 'schemaVersion') return 'Dit is formaat versie 1: "schemaVersion" moet 1.x zijn, bijvoorbeeld "1.0".';
  if (ref.includes('singleLine')) return 'Mag niet leeg zijn en mag geen regeleinden of stuurtekens bevatten.';
  if (ref.includes('plainText')) return 'Bevat niet-toegestane stuurtekens.';
  return 'Heeft niet de verwachte vorm.';
}

function ajvMessage(e: ErrorObject): string {
  const p = e.params as Record<string, unknown>;
  switch (e.keyword) {
    case 'required':
      return `Verplicht veld "${String(p.missingProperty)}" ontbreekt.`;
    case 'type':
      return `Moet van het type ${typeName(String(p.type))} zijn.`;
    case 'enum':
      return `Ongeldige waarde. Toegestaan: ${(p.allowedValues as unknown[]).map((v) => `"${String(v)}"`).join(', ')}.`;
    case 'pattern':
      return patternMessage(e);
    case 'maxLength':
      return `Te lang: maximaal ${String(p.limit)} tekens.`;
    case 'minLength':
      return 'Mag niet leeg zijn.';
    case 'minItems':
      return 'Kies minstens één waarde.';
    case 'maxItems':
      return `Te veel waarden: maximaal ${String(p.limit)}.`;
    case 'uniqueItems':
      return 'Bevat dubbele waarden.';
    case 'format':
      if (p.format === 'date') return 'Moet een datum zijn in de vorm JJJJ-MM-DD.';
      if (p.format === 'email') return 'Moet een geldig e-mailadres zijn.';
      return 'Moet een geldige URL zijn.';
    case 'anyOf':
      if (lastSegment(e.instancePath) === 'contact') return 'Moet een zakelijk e-mailadres of een URL die begint met https:// zijn.';
      return 'Voldoet aan geen van de toegestane vormen.';
    default:
      return e.message ?? 'Ongeldige waarde.';
  }
}

function typeName(t: string): string {
  return ({ string: 'tekst', array: 'lijst', object: 'object', integer: 'geheel getal', number: 'getal', boolean: 'ja/nee' } as Record<string, string>)[t] ?? t;
}

function schemaIssues(errors: ErrorObject[]): ValidationIssue[] {
  // Bij anyOf meldt Ajv ook de fouten van elke afzonderlijke tak; die laten we weg.
  const anyOfPaths = new Set(errors.filter((e) => e.keyword === 'anyOf').map((e) => e.instancePath));
  const seen = new Set<string>();
  const out: ValidationIssue[] = [];
  for (const e of errors) {
    if (e.keyword !== 'anyOf' && anyOfPaths.has(e.instancePath) && e.schemaPath.includes('/anyOf/')) continue;
    const path = e.keyword === 'required' ? `${e.instancePath}/${String((e.params as { missingProperty: string }).missingProperty)}` : e.instancePath;
    const message = ajvMessage(e);
    const key = `${path}|${message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ severity: 'error', code: 'schema', path: path || '/', message });
  }
  return out;
}

// --- Opschonen ---------------------------------------------------------------

function clean(doc: OfferingDocument): OfferingDocument {
  const opt = (s: string | undefined) => (s && s.trim() ? s.trim() : undefined);
  const p = doc.provider;
  return {
    schemaVersion: doc.schemaVersion,
    updated: doc.updated,
    provider: {
      name: p.name.trim(),
      registrationId: p.registrationId,
      website: p.website,
      ...(opt(p.description) ? { description: opt(p.description) } : {}),
      ...(p.logoUrl ? { logoUrl: p.logoUrl } : {}),
      roles: [...p.roles],
      contact: p.contact.trim(),
    },
    capabilities: doc.capabilities.map((c): OfferingCapability => ({
      serviceCode: c.serviceCode,
      ...(c.serviceName ? { serviceName: c.serviceName } : {}),
      deliveryModel: [...c.deliveryModel],
      environmentSuitability: [...c.environmentSuitability],
      ...(c.supportedStandards?.length ? { supportedStandards: c.supportedStandards.map((s) => s.trim()) } : {}),
      maturity: c.maturity,
      ...(opt(c.serviceLevelIndication) ? { serviceLevelIndication: opt(c.serviceLevelIndication) } : {}),
      ...(opt(c.description) ? { description: opt(c.description) } : {}),
      ...(c.product ? { product: { name: c.product.name.trim(), ...(c.product.url ? { url: c.product.url } : {}) } } : {}),
    })),
  };
}

// --- Hoofdfunctie --------------------------------------------------------------

/**
 * Valideert een aanbodbestand. Dezelfde functie wordt gebruikt voor route A (opgehaald bestand),
 * route B (gegenereerd uit de formulieren) en de validator, zodat de drie nooit uiteenlopen.
 */
export function validateOffering(input: unknown, ctx: ValidationContext): ValidationResult {
  if (typeof input === 'string') {
    try {
      input = JSON.parse(input);
    } catch (err) {
      return {
        valid: false,
        issues: [{ severity: 'error', code: 'invalid-json', path: '/', message: `Geen geldige JSON: ${(err as Error).message}` }],
      };
    }
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { valid: false, issues: [{ severity: 'error', code: 'schema', path: '/', message: 'Het bestand moet een JSON-object zijn.' }] };
  }

  const issues: ValidationIssue[] = [];
  const validate = schemaValidator();
  if (!validate(input)) issues.push(...schemaIssues(validate.errors ?? []));
  issues.push(...unknownFields(input as Record<string, unknown>));

  // De semantische controles draaien ook als het schema faalt, zodat een aanbieder alle problemen in één keer ziet.
  issues.push(...semanticIssues(input as Partial<OfferingDocument>, ctx));
  const valid = !issues.some((i) => i.severity === 'error');
  return valid ? { valid, issues, document: clean(input as OfferingDocument) } : { valid, issues };
}

const str = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

/** Controles met referentiedata. Defensief geschreven: de invoer hoeft niet schema-geldig te zijn. */
function semanticIssues(doc: Partial<OfferingDocument>, ctx: ValidationContext): ValidationIssue[] {
  const out: ValidationIssue[] = [];
  const add = (severity: ValidationIssue['severity'], code: ValidationIssue['code'], path: string, message: string) =>
    out.push({ severity, code, path, message });
  const provider = (doc.provider && typeof doc.provider === 'object' ? doc.provider : {}) as Partial<OfferingDocument['provider']>;
  const caps = (Array.isArray(doc.capabilities) ? doc.capabilities : []).filter(
    (c): c is OfferingCapability => !!c && typeof c === 'object',
  );

  // Organisatie-identificatie
  const registrationId = str(provider.registrationId);
  const reg = registrationId ? parseRegistrationId(registrationId) : null;
  if (reg) {
    const scheme = ctx.schemes.get(reg.icd);
    if (!scheme) {
      add('warning', 'unknown-scheme', '/provider/registrationId', `ICD-code ${reg.icd} is niet bekend bij de portal. De beheerder controleert dit bij registratie.`);
    } else if (scheme.pattern && !new RegExp(scheme.pattern).test(reg.identifier)) {
      add('error', 'registration-format', '/provider/registrationId', `"${reg.identifier}" is geen geldig ${scheme.label}-nummer.`);
    }
  }
  if (ctx.expectedRegistrationId && registrationId !== undefined && registrationId !== ctx.expectedRegistrationId) {
    add(
      'error',
      'registration-mismatch',
      '/provider/registrationId',
      `De registratie in het bestand (${registrationId}) is niet die van de geregistreerde deelnemer (${ctx.expectedRegistrationId}).`,
    );
  }

  if (looksLikePrice(str(provider.description))) {
    add('warning', 'possible-price', '/provider/description', 'Deze tekst lijkt een prijs, tarief of korting te bevatten. Prijzen horen niet in de catalogus.');
  }

  const keys = new Map<string, number>();
  caps.forEach((c, i) => {
    const base = `/capabilities/${i}`;
    const code = str(c.serviceCode);
    const svc = code ? ctx.services.get(code) : undefined;
    if (code && /^[A-Z][0-9]{1,3}$/.test(code) && !svc) {
      add('error', 'unknown-service', `${base}/serviceCode`, `Servicecode ${code} bestaat niet in het services model.`);
    } else if (svc) {
      if (svc.status === 'withdrawn') {
        add('warning', 'withdrawn-service', `${base}/serviceCode`, `Verwijst naar vervallen dienst ${code} (${svc.name}). Deze regel wordt niet openbaar getoond.`);
      }
      const name = str(c.serviceName);
      if (name && name.trim().toLowerCase() !== svc.name.toLowerCase()) {
        add('warning', 'service-name-mismatch', `${base}/serviceName`, `"${name}" wijkt af van de naam in het model: "${svc.name}". De code is leidend.`);
      }
    }

    const stds = Array.isArray(c.supportedStandards) ? c.supportedStandards : [];
    stds.forEach((s, j) => {
      if (typeof s === 'string' && s.trim() && !ctx.standards.has(s.trim())) {
        add('warning', 'unknown-standard', `${base}/supportedStandards/${j}`, `Standaard "${s}" is niet herkend en wordt niet gepubliceerd tot de beheerder hem aan de lijst toevoegt.`);
      }
    });

    const productName = c.product && typeof c.product === 'object' ? str(c.product.name) : undefined;
    if (code) {
      const key = `${code}|${(productName ?? '').trim().toLowerCase()}`;
      const prev = keys.get(key);
      if (prev !== undefined) {
        add(
          'error',
          'duplicate-capability',
          base,
          `Dienst ${code} staat al in regel ${prev + 1} met ${productName ? `product "${productName}"` : 'geen productnaam'}. Gebruik per dienst een andere productnaam.`,
        );
      } else keys.set(key, i);
    }

    if (looksLikePrice(str(c.description))) {
      add('warning', 'possible-price', `${base}/description`, 'Deze tekst lijkt een prijs, tarief of korting te bevatten. Prijzen horen niet in de catalogus.');
    }
    if (looksLikePrice(str(c.serviceLevelIndication))) {
      add('warning', 'possible-price', `${base}/serviceLevelIndication`, 'Deze tekst lijkt een prijs, tarief of korting te bevatten. Prijzen horen niet in de catalogus.');
    }
  });
  return out;
}
