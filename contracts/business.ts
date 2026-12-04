export type PropertyValue = string | number | boolean;
export type PropertyRule =
  | { type: 'enum'; values: readonly string[]; required?: boolean }
  | { type: 'number'; min?: number; max?: number; unit?: string; required?: boolean }
  | { type: 'boolean'; required?: boolean };

export type BusinessRegistry = Readonly<Record<string, Readonly<Record<string, PropertyRule>>>>;
export const telemetryLabel = /^[a-zA-Z0-9._:/-]{1,80}$/;

function matches(rule: PropertyRule, value: unknown): boolean {
  switch (rule.type) {
    case 'enum': return typeof value === 'string' && telemetryLabel.test(value) && rule.values.includes(value);
    case 'boolean': return typeof value === 'boolean';
    case 'number': return typeof value === 'number' && Number.isFinite(value) &&
      (rule.min === undefined || value >= rule.min) && (rule.max === undefined || value <= rule.max);
  }
}

export function validBusinessEvent(registry: BusinessRegistry, name: string, values: unknown): values is Record<string, PropertyValue> {
  if (!telemetryLabel.test(name) || !Object.hasOwn(registry, name) ||
      !values || typeof values !== 'object' || Array.isArray(values)) return false;
  const properties = values as Record<string, unknown>;
  const schema = registry[name];
  return Object.keys(properties).length <= 16 &&
    Object.keys(properties).every(key => telemetryLabel.test(key) && Object.hasOwn(schema, key) && matches(schema[key], properties[key])) &&
    Object.entries(schema).every(([key, rule]) => !rule.required || Object.hasOwn(properties, key));
}
