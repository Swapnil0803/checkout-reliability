import { expect, type APIResponse } from "@playwright/test";

/**
 * Assert an error response by status AND stable error code.
 * Checking the status alone is weak: many different failures share 400 or 404.
 * Returns the parsed error so tests can make further checks on `details`.
 */
export async function expectApiError(res: APIResponse, status: number, code: string) {
  const body = await res.json();
  expect(res.status(), `expected ${status} ${code}, got body ${JSON.stringify(body)}`).toBe(status);
  expect(body.error?.code).toBe(code);
  expect(typeof body.error?.message).toBe("string");
  return body.error as { code: string; message: string; details?: unknown };
}
