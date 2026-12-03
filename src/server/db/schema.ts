import { sql } from 'drizzle-orm';
import {
  customType,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

const bytea = customType<{ data: Uint8Array; driverData: Uint8Array }>({
  dataType: () => 'bytea',
});

// ---------------------------------------------------------------------------
// Capability-laag: het services model (referentiedata, alleen-lezen in de UI)
// ---------------------------------------------------------------------------

export const serviceModelImports = pgTable('service_model_import', {
  id: serial('id').primaryKey(),
  exported: text('exported'),
  source: text('source'),
  importedAt: timestamp('imported_at', { withTimezone: true }).notNull().defaultNow(),
  importedBy: text('imported_by'),
  document: jsonb('document').notNull(),
  summary: jsonb('summary').notNull(),
});

export const categories = pgTable('category', {
  key: text('key').primaryKey(),
  name: text('name').notNull(),
  description: text('description').notNull(),
  position: integer('position').notNull(),
});

export const services = pgTable('service', {
  code: text('code').primaryKey(),
  name: text('name').notNull(),
  categoryKey: text('category_key')
    .notNull()
    .references(() => categories.key),
  nature: text('nature').notNull(),
  dsscServiceType: text('dssc_service_type'),
  definition: text('definition').notNull(),
  /** 'active' | 'withdrawn' — diensten worden nooit verwijderd. */
  status: text('status').notNull().default('active'),
  withdrawnAt: timestamp('withdrawn_at', { withTimezone: true }),
  position: integer('position').notNull(),
});

export const serviceHistory = pgTable('service_history', {
  id: serial('id').primaryKey(),
  code: text('code').notNull(),
  field: text('field').notNull(),
  oldValue: text('old_value'),
  newValue: text('new_value'),
  importId: integer('import_id').references(() => serviceModelImports.id),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
});

export const standards = pgTable('standard', {
  name: text('name').primaryKey(),
  type: text('type').notNull(),
  /** 'active' | 'withdrawn' */
  status: text('status').notNull().default('active'),
});

/** ISO/IEC 6523 identificatieschema's die de portal kent (ICD-codes). */
export const registrationSchemes = pgTable('registration_scheme', {
  icd: text('icd').primaryKey(),
  label: text('label').notNull(),
  name: text('name').notNull(),
  country: text('country'),
  /** Optionele reguliere expressie voor de identifier binnen dit schema. */
  pattern: text('pattern'),
});

// ---------------------------------------------------------------------------
// Aanbod-laag
// ---------------------------------------------------------------------------

export const providers = pgTable(
  'provider',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    slug: text('slug').notNull().unique(),
    name: text('name').notNull(),
    registrationIcd: text('registration_icd')
      .notNull()
      .references(() => registrationSchemes.icd),
    registrationIdentifier: text('registration_identifier').notNull(),
    /** Domein vastgelegd bij registratie door de beheerder; basis voor de domeincontrole van route A. */
    registeredDomain: text('registered_domain').notNull(),
    website: text('website').notNull(),
    description: text('description'),
    logo: bytea('logo'),
    logoMime: text('logo_mime'),
    logoUpdatedAt: timestamp('logo_updated_at', { withTimezone: true }),
    roles: text('roles').array().notNull().default(sql`'{}'::text[]`),
    contact: text('contact'),
    mouVersion: text('mou_version').notNull(),
    registeredAt: date('registered_at').notNull(),
    /** 'active' | 'terminated' */
    status: text('status').notNull().default('active'),
    terminatedAt: timestamp('terminated_at', { withTimezone: true }),
    /** 'file' (route A) | 'portal' (route B) */
    route: text('route').notNull().default('portal'),
    sourceUrl: text('source_url'),
    hiddenReason: text('hidden_reason'),
    hiddenAt: timestamp('hidden_at', { withTimezone: true }),
    lastConfirmedAt: timestamp('last_confirmed_at', { withTimezone: true }),
    lastChangedAt: timestamp('last_changed_at', { withTimezone: true }),
    /** Gezet zodra een bron 30 dagen niet bevestigd is (M3); leeg = in orde. */
    unconfirmedSince: timestamp('unconfirmed_since', { withTimezone: true }),
  },
  (t) => [uniqueIndex('provider_registration_unique').on(t.registrationIcd, t.registrationIdentifier)],
);

export const offeringVersions = pgTable(
  'offering_version',
  {
    id: serial('id').primaryKey(),
    providerId: uuid('provider_id')
      .notNull()
      .references(() => providers.id),
    /** 'file' | 'portal' */
    source: text('source').notNull(),
    document: jsonb('document').notNull(),
    contentHash: text('content_hash').notNull(),
    issues: jsonb('issues').notNull(),
    publishedAt: timestamp('published_at', { withTimezone: true }).notNull().defaultNow(),
    publishedBy: text('published_by'),
  },
  (t) => [index('offering_version_provider_idx').on(t.providerId)],
);

/** De regels van de actuele gepubliceerde versie, genormaliseerd voor zoeken en vergelijken. */
export const capabilities = pgTable(
  'capability',
  {
    id: serial('id').primaryKey(),
    providerId: uuid('provider_id')
      .notNull()
      .references(() => providers.id),
    offeringVersionId: integer('offering_version_id')
      .notNull()
      .references(() => offeringVersions.id),
    position: integer('position').notNull(),
    serviceCode: text('service_code')
      .notNull()
      .references(() => services.code),
    deliveryModel: text('delivery_model').array().notNull(),
    environmentSuitability: text('environment_suitability').array().notNull(),
    /** Zoals opgegeven; welke herkend zijn, bepaalt de standaardenlijst bij het lezen. */
    standards: text('standards').array().notNull().default(sql`'{}'::text[]`),
    maturity: text('maturity').notNull(),
    serviceLevelIndication: text('service_level_indication'),
    description: text('description'),
    productName: text('product_name'),
    productUrl: text('product_url'),
  },
  (t) => [
    uniqueIndex('capability_unique').on(t.providerId, t.serviceCode, sql`coalesce(${t.productName}, '')`),
    index('capability_service_idx').on(t.serviceCode),
  ],
);

export const auditLog = pgTable('audit_log', {
  id: serial('id').primaryKey(),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  actor: text('actor').notNull(),
  action: text('action').notNull(),
  target: text('target'),
  details: jsonb('details'),
});
