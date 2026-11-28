import { expect } from "@playwright/test";
import type { Product } from "../../src/domain/types.js";
import type { CommerceClient } from "./client.js";

/**
 * STOCK CONSERVATION: units are never created or lost.
 *
 *   for every product:  seeded stock  ==  current stock  +  units sold in all orders
 *   and current stock is never negative.
 *
 * The fixture runs this after EVERY test, so a bug that deducts stock without an order,
 * deducts twice, or creates an order without deducting fails the suite even in tests
 * that were not written to look for it.
 */
export async function expectStockConserved(client: CommerceClient, seed: readonly Product[]) {
  const [stock, orders] = await Promise.all([client.stockOf(), client.orders()]);

  const sold: Record<string, number> = {};
  for (const order of orders) {
    for (const line of order.lines) sold[line.productId] = (sold[line.productId] ?? 0) + line.quantity;
  }

  const violations: string[] = [];
  for (const p of seed) {
    const current = stock[p.id];
    const unitsSold = sold[p.id] ?? 0;
    if (current === undefined) violations.push(`${p.id}: missing from catalogue`);
    else if (current < 0) violations.push(`${p.id}: negative stock ${current}`);
    else if (current + unitsSold !== p.stock) {
      violations.push(`${p.id}: seeded ${p.stock} != current ${current} + sold ${unitsSold}`);
    }
  }

  expect(violations, "stock conservation invariant").toEqual([]);
}
