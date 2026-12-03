/** Vorm van data-space-services.json (export uit Fibery). */
export interface ServiceModelFile {
  source?: string;
  exported?: string;
  note?: string;
  categories: { key: string; name: string; description: string }[];
  services: {
    code: string;
    name: string;
    category: string;
    nature: string;
    dsscServiceType: string | null;
    definition: string;
    [extra: string]: unknown;
  }[];
  enums: {
    deliveryModel: string[];
    environmentSuitability: string[];
    maturity: string[];
  };
  standards: { name: string; type: string }[];
}

export interface ServiceRecord {
  code: string;
  name: string;
  categoryKey: string;
  nature: string;
  dsscServiceType: string | null;
  definition: string;
  status: 'active' | 'withdrawn';
}

export interface ModelDiff {
  added: string[];
  renamed: { code: string; from: string; to: string }[];
  changed: { code: string; fields: string[] }[];
  withdrawn: string[];
  reinstated: string[];
  standardsAdded: string[];
  standardsWithdrawn: string[];
}
