import { z } from "zod";
import { ApiError } from "./errors.js";

/**
 * Positive whole number, no coercion. Zod 4's .int() also rejects values above
 * Number.MAX_SAFE_INTEGER, NaN and Infinity. "2" (a string) is rejected on purpose.
 * See DECISIONS.md D8.
 */
export const quantitySchema = z.number().int().positive();

/** .strict() rejects unknown fields, so a typo like { "qty": 2 } fails loudly. */
export const setCartItemBody = z.object({ quantity: quantitySchema }).strict();

export const checkoutBody = z.object({ cartId: z.string().min(1) }).strict();

/**
 * Idempotency-Key is required on checkout (D2). Clients normally send a UUID.
 * We accept any printable ASCII key of 1-255 characters.
 */
export function requireIdempotencyKey(header: string | undefined): string {
  if (header === undefined || header.trim() === "") {
    throw new ApiError(400, "IDEMPOTENCY_KEY_REQUIRED", "Idempotency-Key header is required for checkout");
  }
  if (header.length > 255 || !/^[\x21-\x7E]+$/.test(header)) {
    throw new ApiError(400, "INVALID_IDEMPOTENCY_KEY", "Idempotency-Key must be 1-255 printable ASCII characters");
  }
  return header;
}

/** Parse a request body or throw a 400 with a precise error code. */
export function parseBody<T>(schema: z.ZodType<T>, body: unknown): T {
  // Express 5 leaves req.body undefined when no JSON body was sent.
  const result = schema.safeParse(body ?? {});
  if (result.success) return result.data;

  const details = result.error.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
  const quantityProblem = result.error.issues.some((i) => i.path[0] === "quantity");

  throw quantityProblem
    ? new ApiError(400, "INVALID_QUANTITY", "Quantity must be a positive whole number", details)
    : new ApiError(400, "VALIDATION_ERROR", "Request body is invalid", details);
}
