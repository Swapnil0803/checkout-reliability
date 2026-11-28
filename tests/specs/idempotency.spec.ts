import { randomUUID } from "node:crypto";
import type { APIResponse } from "@playwright/test";
import { test, expect } from "../fixtures/api.js";
import { captureState, expectApiError, expectNoSideEffects, expectStockDelta } from "../support/assertions.js";

// Seed (src/seed.ts): keyboard 10, mouse 5, cable 1

const replayHeader = (res: APIResponse) => res.headers()["idempotent-replayed"];

test.describe("Idempotent retry: same key + same payload", () => {
  test("returns the original order and deducts stock only once", async ({ client }) => {
    const key = randomUUID();
    const cartId = await client.cartWith({ "p-keyboard": 1, "p-mouse": 2 });
    const start = await captureState(client);

    // Original request (imagine the client timed out before reading this response)
    const first = await client.checkout(cartId, { key });
    expect(first.status()).toBe(201);
    expect(replayHeader(first)).toBe("false");
    const original = await first.json();

    // After request 1: one order, stock deducted once
    await expectStockDelta(client, start, { "p-keyboard": -1, "p-mouse": -2 });
    expect((await client.orders()).map((o) => o.id)).toEqual([original.id]);

    // Retry with the same key and identical payload
    const retry = await client.checkout(cartId, { key });

    // Response: identical status and body, flagged as a replay
    expect(retry.status()).toBe(201);
    expect(replayHeader(retry)).toBe("true");
    expect(await retry.json()).toEqual(original);

    // After request 2: STILL one order with the same id, stock NOT deducted again
    await expectStockDelta(client, start, { "p-keyboard": -1, "p-mouse": -2 });
    expect((await client.orders()).map((o) => o.id)).toEqual([original.id]);
  });

  test("many retries still produce exactly one order", async ({ client }) => {
    const key = randomUUID();
    const cartId = await client.cartWith({ "p-mouse": 1 });
    const start = await captureState(client);

    const ids: string[] = [];
    for (let i = 0; i < 5; i++) {
      const res = await client.checkout(cartId, { key });
      expect(res.status()).toBe(201);
      ids.push((await res.json()).id);
    }

    expect(new Set(ids).size, "every attempt returned the same order id").toBe(1);
    expect(await client.orders()).toHaveLength(1);
    await expectStockDelta(client, start, { "p-mouse": -1 });
  });

  test("the fingerprint ignores JSON formatting: same content with different whitespace is a replay", async ({ api, client }) => {
    const key = randomUUID();
    const cartId = await client.cartWith({ "p-mouse": 1 });

    const first = await client.checkout(cartId, { key });
    const original = await first.json();

    // Same JSON content, sent as a differently formatted raw string
    const retry = await api.post("/checkout", {
      headers: { "Idempotency-Key": key, "content-type": "application/json" },
      data: `{\n   "cartId" :  "${cartId}"\n}`,
    });

    expect(retry.status()).toBe(201);
    expect(replayHeader(retry)).toBe("true");
    expect((await retry.json()).id).toBe(original.id);
    expect(await client.orders()).toHaveLength(1);
  });

  test("the replay is served even though the cart is now locked", async ({ client }) => {
    // Without the idempotency lookup running first, this retry would get CART_ALREADY_CHECKED_OUT.
    const key = randomUUID();
    const cartId = await client.cartWith({ "p-cable": 1 });
    const original = await (await client.checkout(cartId, { key })).json();
    expect((await (await client.getCart(cartId)).json()).status).toBe("checked_out");

    const retry = await client.checkout(cartId, { key });

    expect(retry.status()).toBe(201);
    expect((await retry.json()).id).toBe(original.id);
  });
});

test.describe("Idempotent retry: same key + different payload", () => {
  test("is rejected with 422 and changes neither stock nor orders", async ({ client }) => {
    const key = randomUUID();
    const cartA = await client.cartWith({ "p-mouse": 2 });
    const cartB = await client.cartWith({ "p-keyboard": 3 }); // valid and in stock: only the key reuse is wrong

    const first = await client.checkout(cartA, { key });
    expect(first.status()).toBe(201);
    const original = await first.json();
    const afterFirst = await captureState(client);

    // Reuse the key for a different purchase
    const reused = await client.checkout(cartB, { key });

    await expectApiError(reused, 422, "IDEMPOTENCY_KEY_REUSED");
    await expectNoSideEffects(client, afterFirst); // keyboard not deducted, no new order
    expect((await client.orders()).map((o) => o.id)).toEqual([original.id]);
    expect((await (await client.getCart(cartB)).json()).status, "cart B untouched").toBe("open");
  });

  test("the original key still replays correctly after a rejected reuse", async ({ client }) => {
    const key = randomUUID();
    const cartA = await client.cartWith({ "p-mouse": 2 });
    const cartB = await client.cartWith({ "p-keyboard": 1 });
    const original = await (await client.checkout(cartA, { key })).json();

    await expectApiError(await client.checkout(cartB, { key }), 422, "IDEMPOTENCY_KEY_REUSED");
    const retry = await client.checkout(cartA, { key });

    expect(retry.status()).toBe(201);
    expect((await retry.json()).id).toBe(original.id);
    expect(await client.orders()).toHaveLength(1);
  });

  test("the other cart can still be checked out with its own new key", async ({ client }) => {
    const key = randomUUID();
    const cartA = await client.cartWith({ "p-mouse": 2 });
    const cartB = await client.cartWith({ "p-keyboard": 1 });
    await client.checkout(cartA, { key });
    await expectApiError(await client.checkout(cartB, { key }), 422, "IDEMPOTENCY_KEY_REUSED");
    const before = await captureState(client);

    const res = await client.checkout(cartB, { key: randomUUID() });

    expect(res.status()).toBe(201);
    await expectStockDelta(client, before, { "p-keyboard": -1 });
    expect(await client.orders()).toHaveLength(2);
  });

  test("a reused key with a malformed body is rejected as invalid input first", async ({ client }) => {
    const key = randomUUID();
    const cartId = await client.cartWith({ "p-mouse": 1 });
    await client.checkout(cartId, { key });
    const before = await captureState(client);

    await expectApiError(await client.checkout(cartId, { key, body: { cartId, extra: 1 } }), 400, "VALIDATION_ERROR");
    await expectNoSideEffects(client, before);
  });
});

test.describe("Idempotency keys and rejected checkouts (D5)", () => {
  test("a rejected checkout does not store the key, so the same key works after the cart is fixed", async ({ client }) => {
    const key = randomUUID();
    const cartId = await client.cartWith({ "p-mouse": 6 }); // stock 5: will be rejected
    const start = await captureState(client);

    await expectApiError(await client.checkout(cartId, { key }), 409, "INSUFFICIENT_STOCK");
    await expectNoSideEffects(client, start);

    await client.setItem(cartId, "p-mouse", { quantity: 5 });
    const res = await client.checkout(cartId, { key });

    expect(res.status()).toBe(201);
    expect(replayHeader(res), "a fresh checkout, not a replay of the failure").toBe("false");
    await expectStockDelta(client, start, { "p-mouse": -5 });
    expect(await client.orders()).toHaveLength(1);

    // From now on the key IS bound to this successful order
    const retry = await client.checkout(cartId, { key });
    expect((await retry.json()).id).toBe((await res.json()).id);
    await expectStockDelta(client, start, { "p-mouse": -5 });
  });

  test("a key from a rejected attempt can be used for a different cart", async ({ client }) => {
    const key = randomUUID();
    const tooBig = await client.cartWith({ "p-cable": 2 }); // stock 1
    const ok = await client.cartWith({ "p-cable": 1 });

    await expectApiError(await client.checkout(tooBig, { key }), 409, "INSUFFICIENT_STOCK");
    const before = await captureState(client);
    const res = await client.checkout(ok, { key });

    expect(res.status()).toBe(201);
    await expectStockDelta(client, before, { "p-cable": -1 });
  });
});
