import { expect, type APIResponse } from "@playwright/test";
import type { CommerceClient, Order } from "./client.js";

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

export type StateSnapshot = { stock: Record<string, number>; orderIds: string[] };

/** Capture everything a checkout could change: every product's stock and the set of orders. */
export async function captureState(client: CommerceClient): Promise<StateSnapshot> {
  const [stock, orders] = await Promise.all([client.stockOf(), client.orders()]);
  return { stock, orderIds: orders.map((o) => o.id).sort() };
}

/** Prove a rejected request had no side effects: same stock, and no order created. */
export async function expectNoSideEffects(client: CommerceClient, before: StateSnapshot) {
  const after = await captureState(client);
  expect(after.stock, "stock must be unchanged").toEqual(before.stock);
  expect(after.orderIds, "no order may be created").toEqual(before.orderIds);
}

/** Prove stock moved by exactly the expected amounts, and nothing else moved. */
export async function expectStockDelta(
  client: CommerceClient,
  before: StateSnapshot,
  delta: Record<string, number>,
) {
  const expected = { ...before.stock };
  for (const [id, d] of Object.entries(delta)) expected[id] = (expected[id] ?? 0) + d;
  expect(await client.stockOf(), "stock after checkout").toEqual(expected);
}

/** An order's arithmetic must be internally consistent. */
export function expectOrderTotalsConsistent(order: Order) {
  for (const line of order.lines) {
    expect(line.lineTotalMinor, `${line.productId} line total`).toBe(line.unitPriceMinor * line.quantity);
  }
  expect(order.totalMinor, "order total").toBe(order.lines.reduce((s, l) => s + l.lineTotalMinor, 0));
}
