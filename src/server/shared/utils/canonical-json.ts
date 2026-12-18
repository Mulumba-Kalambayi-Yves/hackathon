export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonObject | JsonArray;
export interface JsonObject {
  [key: string]: JsonValue;
}
export type JsonArray = JsonValue[];

/**
 * Recursively sorts object keys alphabetically so JSON serialization
 * is strictly deterministic across runtimes and key insertion orders.
 */
export function canonicalizeValue(value: unknown): JsonValue {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === 'boolean' || typeof value === 'string') {
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      return null;
    }
    return Object.is(value, -0) ? 0 : value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const sortedKeys = Object.keys(record).sort();
    const result: JsonObject = {};
    for (const key of sortedKeys) {
      const prop = record[key];
      if (prop !== undefined) {
        result[key] = canonicalizeValue(prop);
      }
    }
    return result;
  }
  return String(value);
}

export function canonicalJsonStringify(value: unknown): string {
  return JSON.stringify(canonicalizeValue(value));
}

export function normalizeFactsJson(input: string | Record<string, unknown>): JsonValue {
  if (typeof input === 'string') {
    const parsed: unknown = JSON.parse(input);
    return canonicalizeValue(parsed);
  }
  return canonicalizeValue(input);
}

export function normalizeTriggeredRules(rules: readonly string[]): string[] {
  return Array.from(new Set(rules.map((r) => r.trim()).filter((r) => r.length > 0))).sort();
}
