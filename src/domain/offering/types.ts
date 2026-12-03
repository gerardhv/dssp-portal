export interface OfferingProvider {
  name: string;
  registrationId: string;
  website: string;
  description?: string;
  logoUrl?: string;
  roles: string[];
  contact: string;
}

export interface OfferingCapability {
  serviceCode: string;
  serviceName?: string;
  deliveryModel: string[];
  environmentSuitability: string[];
  supportedStandards?: string[];
  maturity: string;
  serviceLevelIndication?: string;
  description?: string;
  product?: { name: string; url?: string };
}

export interface OfferingDocument {
  $schema?: string;
  schemaVersion: string;
  updated: string;
  provider: OfferingProvider;
  capabilities: OfferingCapability[];
}

export type Severity = 'error' | 'warning' | 'info';

export type IssueCode =
  | 'invalid-json'
  | 'schema'
  | 'unknown-service'
  | 'withdrawn-service'
  | 'service-name-mismatch'
  | 'unknown-standard'
  | 'duplicate-capability'
  | 'registration-mismatch'
  | 'registration-format'
  | 'unknown-scheme'
  | 'possible-price'
  | 'unknown-field';

export interface ValidationIssue {
  severity: Severity;
  code: IssueCode;
  /** JSON-pointer naar de plek in het document, bijv. "/capabilities/0/maturity". */
  path: string;
  message: string;
}

export interface ValidationContext {
  /** Alle diensten die de portal kent, ook vervallen. */
  services: Map<string, { name: string; status: string }>;
  /** Namen van actieve standaarden. */
  standards: Set<string>;
  /** Bekende ICD-codes met optioneel patroon. */
  schemes: Map<string, { label: string; pattern: string | null }>;
  /** Verwachte registrationId ("0106:12345678"), indien bekend. */
  expectedRegistrationId?: string;
}

export interface ValidationResult {
  valid: boolean;
  issues: ValidationIssue[];
  /** Het document zonder onbekende velden; alleen aanwezig als er geen fouten zijn. */
  document?: OfferingDocument;
}
