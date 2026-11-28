import { randomUUID } from "node:crypto";
import { test, expect } from "../fixtures/api.js";
import { captureState, expectStockDelta } from "../support/assertions.js";

// Seed (src/seed.ts): keyboard 10, mouse 5, cable 1
//
// These tests fire requests at the same time with Promise.all. They pass today because the
// checkout critical section is synchronous (D1, D3). They exist to catch the day someone adds
// an `await` (e.g. a database call) between "check stock" and "deduct stock". A planted defect
// that does exactly that makes these tests fail (see the Module 5 notes / regression runs).

const statusCounts = (statuses: number[]) =>
  statuses.reduce<Record<number, number>>((acc, s) => ({ ...acc, [s]: (acc[s] ?? 0) + 1 }), {});

test.describe("Concurrency", () => {
  test("10 simultaneous retries with the same key produce exactly one order", async ({ client }) => {
    const key = randomUUID();
    const cartId = await client.cartWith({ "p-mouse": 2 });
    const before = await captureState(client);

    const responses = await Promise.all(Array.from({ length: 10 }, () => client.checkout(cartId, { key })));

    expect(responses.map((r) => r.status())).toEqual(Array(10).fill(201));
    const ids = await Promise.all(responses.map(async (r) => (await r.json()).id));
    expect(new Set(ids).size, "all responses carry the same order id").toBe(1);
    expect(await client.orders()).toHaveLength(1);
    await expectStockDelta(client, before, { "p-mouse": -2 });
  });

  test("10 carts racing for the last unit: exactly one wins, no overselling", async ({ client }) => {
    const carts = await Promise.all(Array.from({ length: 10 }, () => client.cartWith({ "p-cable": 1 })));

    const responses = await Promise.all(carts.map((cartId) => client.checkout(cartId)));

    expect(statusCounts(responses.map((r) => r.status()))).toEqual({ 201: 1, 409: 9 });
    for (const r of responses.filter((r) => r.status() === 409)) {
      expect((await r.json()).error.code).toBe("INSUFFICIENT_STOCK");
    }
    expect((await client.stockOf())["p-cable"]).toBe(0);
    expect(await client.orders()).toHaveLength(1);
  });

  test("8 carts racing for 5 units: exactly 5 succeed and stock ends at zero", async ({ client }) => {
    const carts = await Promise.all(Array.from({ length: 8 }, () => client.cartWith({ "p-mouse": 1 })));

    const responses = await Promise.all(carts.map((cartId) => client.checkout(cartId)));

    expect(statusCounts(responses.map((r) => r.status()))).toEqual({ 201: 5, 409: 3 });
    expect((await client.stockOf())["p-mouse"]).toBe(0);
    expect(await client.orders()).toHaveLength(5);
  });

  test("the same cart checked out with 5 different keys at once creates one order", async ({ client }) => {
    const cartId = await client.cartWith({ "p-keyboard": 3 });
    const before = await captureState(client);

    const responses = await Promise.all(Array.from({ length: 5 }, () => client.checkout(cartId)));

    expect(statusCounts(responses.map((r) => r.status()))).toEqual({ 201: 1, 409: 4 });
    for (const r of responses.filter((r) => r.status() === 409)) {
      expect((await r.json()).error.code).toBe("CART_ALREADY_CHECKED_OUT");
    }
    expect(await client.orders()).toHaveLength(1);
    await expectStockDelta(client, before, { "p-keyboard": -3 });
  });
});
