import crypto from 'crypto';

/**
 * Deterministic canonical JSON serialization with sorted object keys.
 * Ensures SHA-256 payload hashes remain identical before and after
 * PostgreSQL JSONB storage (which reorders object keys).
 */
export function canonicalJsonStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? 'null' : canonicalJsonStringify(item))).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  const entries = keys.map((k) => `${JSON.stringify(k)}:${canonicalJsonStringify(obj[k])}`);
  return `{${entries.join(',')}}`;
}

export function hashApprovalPayload(payload: unknown): string {
  return crypto.createHash('sha256').update(canonicalJsonStringify(payload)).digest('hex');
}
