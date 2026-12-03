import schema from './offering-v1.schema.json';

/**
 * Keuzelijsten van formaat v1. Bron is het JSON Schema zelf, zodat schema, formulieren en
 * importcontrole nooit uiteenlopen.
 */
const defs = schema.$defs;
const cap = defs.capability.properties;

export const DELIVERY_MODELS = cap.deliveryModel.items.enum as readonly string[];
export const ENVIRONMENTS = cap.environmentSuitability.items.enum as readonly string[];
export const MATURITY = cap.maturity.enum as readonly string[];
export const ROLES = defs.provider.properties.roles.items.enum as readonly string[];

export const SCHEMA_VERSION = '1.0';
export const SCHEMA_PATH = '/schema/offering/v1.json';
