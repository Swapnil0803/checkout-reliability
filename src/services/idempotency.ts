import { createHash } from "node:crypto";

export type IdempotencyRecord = {
  key: string;
  /** SHA-256 of the canonical request body. Same purchase => same fingerprint. */
  fingerprint: string;
  orderId: string;
  createdAt: string;
};

/**
 * JSON.stringify with object keys sorted at every level, so {a:1,b:2} and {b:2,a:1}
 * produce the same string. Without this, a client that serialises keys in a different
 * order on retry would be wrongly rejected as "different payload".
 */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.keys(value as Record<string, unknown>)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson((value as Record<string, unknown>)[k])}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value);
}

export function fingerprint(body: unknown): string {
  return createHash("sha256").update(canonicalJson(body)).digest("hex");
}
