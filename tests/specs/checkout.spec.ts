import { test, expect } from "../fixtures/api.js";
import {
  captureState,
  expectApiError,
  expectNoSideEffects,
  expectOrderTotalsConsistent,
  expectStockDelta,
} from "../support/assertions.js";
import { NO_KEY } from "../support/client.js";

// Seed (src/seed.ts): keyboard 10 @ 349_900, mouse 5 @ 129_900, cable 1 @ 49_900

test.describe("Checkout: success", () => {
  test("multi-item checkout creates one order and deducts each product once", async ({ client }) => {
    const cartId = await client.cartWith({ "p-keyboard": 2, "p-mouse": 3 });
    const before = await captureState(client);

    const res = await client.checkout(cartId);

    // Response
    expect(res.status()).toBe(201);
    const order = await res.json();
    expect(order).toMatchObject({
      id: expect.stringMatching(/^ord_/),
      cartId,
      lines: [
        { productId: "p-keyboard", name: "Mechanical Keyboard", unitPriceMinor: 349_900, quantity: 2, lineTotalMinor: 699_800 },
        { productId: "p-mouse", name: "Wireless Mouse", unitPriceMinor: 129_900, quantity: 3, lineTotalMinor: 389_700 },
      ],
      totalMinor: 1_089_500,
    });
    expectOrderTotalsConsistent(order);

    // State: stock moved by exactly the purchased amounts; untouched product unchanged
    await expectStockDelta(client, before, { "p-keyboard": -2, "p-mouse": -3 });

    // State: exactly one new order, and it is the one we were given
    const orders = await client.orders();
    expect(orders.map((o) => o.id)).toEqual([order.id]);

    // Retrieval returns the same order
    const fetched = await client.getOrder(order.id);
    expect(fetched.status()).toBe(200);
    expect(await fetched.json()).toEqual(order);

    // The cart is now locked (D4)
    expect((await (await client.getCart(cartId)).json()).status).toBe("checked_out");
  });

  test("checkout at the exact stock limit succeeds and leaves zero stock", async ({ client }) => {
    const cartId = await client.cartWith({ "p-mouse": 5 }); // stock is exactly 5
    const before = await captureState(client);

    const res = await client.checkout(cartId);

    expect(res.status()).toBe(201);
    await expectStockDelta(client, before, { "p-mouse": -5 });
    expect((await client.stockOf())["p-mouse"]).toBe(0);
    expect(await client.orders()).toHaveLength(1);
  });

  test("the last unit can be sold once; a second cart for it is rejected", async ({ client }) => {
    const first = await client.cartWith({ "p-cable": 1 });
    const second = await client.cartWith({ "p-cable": 1 });

    expect((await client.checkout(first)).status()).toBe(201);
    const afterFirst = await captureState(client);

    const err = await expectApiError(await client.checkout(second), 409, "INSUFFICIENT_STOCK");

    expect(err.details).toEqual([{ productId: "p-cable", requested: 1, available: 0 }]);
    await expectNoSideEffects(client, afterFirst);
  });
});

test.describe("Checkout: all-or-nothing rejection", () => {
  test("one unit above available stock is rejected with no side effects", async ({ client }) => {
    const cartId = await client.cartWith({ "p-mouse": 6 }); // stock is 5
    const before = await captureState(client);

    const err = await expectApiError(await client.checkout(cartId), 409, "INSUFFICIENT_STOCK");

    expect(err.details).toEqual([{ productId: "p-mouse", requested: 6, available: 5 }]);
    await expectNoSideEffects(client, before);
    expect((await (await client.getCart(cartId)).json()).status).toBe("open"); // can be fixed and retried
  });

  // The brief's key scenario. We run it with the short item LAST and FIRST:
  // a "deduct as you go" bug only shows up when a valid item is processed before the short one.
  const orderings: Array<[label: string, items: Record<string, number>]> = [
    ["short item last", { "p-keyboard": 2, "p-mouse": 6 }],
    ["short item first", { "p-mouse": 6, "p-keyboard": 2 }],
  ];

  for (const [label, items] of orderings) {
    test(`multi-item checkout with one product short (${label}) changes no stock and creates no order`, async ({ client }) => {
      const cartId = await client.cartWith(items);
      const before = await captureState(client);

      const res = await client.checkout(cartId);

      // 1. Response: rejected, and the error names only the short product
      const err = await expectApiError(res, 409, "INSUFFICIENT_STOCK");
      expect(err.details).toEqual([{ productId: "p-mouse", requested: 6, available: 5 }]);

      // 2. State: BOTH products' stock is exactly as before (the in-stock keyboard was not deducted)
      const stock = await client.stockOf();
      expect(stock["p-keyboard"], "in-stock product must not be deducted").toBe(before.stock["p-keyboard"]);
      expect(stock["p-mouse"], "short product must not be deducted").toBe(before.stock["p-mouse"]);

      // 3. State: no order exists
      expect(await client.orders(), "no order may be created").toEqual([]);
      await expectNoSideEffects(client, before);
    });
  }

  test("reports every short product, not just the first", async ({ client }) => {
    const cartId = await client.cartWith({ "p-mouse": 6, "p-keyboard": 1, "p-cable": 2 });
    const before = await captureState(client);

    const err = await expectApiError(await client.checkout(cartId), 409, "INSUFFICIENT_STOCK");

    expect(err.details).toEqual([
      { productId: "p-mouse", requested: 6, available: 5 },
      { productId: "p-cable", requested: 2, available: 1 },
    ]);
    await expectNoSideEffects(client, before);
  });

  test("a rejected cart can be corrected and then checked out", async ({ client }) => {
    const cartId = await client.cartWith({ "p-keyboard": 1, "p-mouse": 6 });
    await expectApiError(await client.checkout(cartId), 409, "INSUFFICIENT_STOCK");

    await client.setItem(cartId, "p-mouse", { quantity: 5 });
    const before = await captureState(client);
    const res = await client.checkout(cartId);

    expect(res.status()).toBe(201);
    await expectStockDelta(client, before, { "p-keyboard": -1, "p-mouse": -5 });
    expect(await client.orders()).toHaveLength(1);
  });
});

test.describe("Checkout: request validation", () => {
  test("an empty cart is rejected", async ({ client }) => {
    const cartId = await client.newCartId();
    const before = await captureState(client);

    await expectApiError(await client.checkout(cartId), 400, "EMPTY_CART");
    await expectNoSideEffects(client, before);
  });

  test("an unknown cart is rejected", async ({ client }) => {
    const before = await captureState(client);
    await expectApiError(await client.checkout("cart_missing"), 404, "CART_NOT_FOUND");
    await expectNoSideEffects(client, before);
  });

  test("a missing Idempotency-Key is rejected before anything changes (D2)", async ({ client }) => {
    const cartId = await client.cartWith({ "p-mouse": 1 });
    const before = await captureState(client);

    await expectApiError(await client.checkout(cartId, { key: NO_KEY }), 400, "IDEMPOTENCY_KEY_REQUIRED");
    await expectNoSideEffects(client, before);
    expect((await (await client.getCart(cartId)).json()).status).toBe("open");
  });

  test("an over-long Idempotency-Key is rejected", async ({ client }) => {
    const cartId = await client.cartWith({ "p-mouse": 1 });
    const before = await captureState(client);

    await expectApiError(await client.checkout(cartId, { key: "k".repeat(256) }), 400, "INVALID_IDEMPOTENCY_KEY");
    await expectNoSideEffects(client, before);
  });

  for (const [label, body] of [
    ["missing cartId", {}],
    ["non-string cartId", { cartId: 123 }],
    ["unknown field", { cartId: "x", coupon: "FREE" }],
  ] as const) {
    test(`a malformed checkout body is rejected: ${label}`, async ({ client }) => {
      const before = await captureState(client);
      await expectApiError(await client.checkout("ignored", { body }), 400, "VALIDATION_ERROR");
      await expectNoSideEffects(client, before);
    });
  }
});

test.describe("Checkout: cart is locked after success (D4)", () => {
  test("a checked-out cart cannot be edited", async ({ client }) => {
    const cartId = await client.cartWith({ "p-mouse": 1 });
    expect((await client.checkout(cartId)).status()).toBe(201);
    const before = await captureState(client);

    await expectApiError(await client.setItem(cartId, "p-mouse", { quantity: 3 }), 409, "CART_LOCKED");
    await expectApiError(await client.setItem(cartId, "p-keyboard", { quantity: 1 }), 409, "CART_LOCKED");
    await expectApiError(await client.removeItem(cartId, "p-mouse"), 409, "CART_LOCKED");

    expect((await (await client.getCart(cartId)).json()).items).toEqual([{ productId: "p-mouse", quantity: 1 }]);
    await expectNoSideEffects(client, before);
  });

  test("checking out the same cart again with a NEW key is rejected, not a second order", async ({ client }) => {
    const cartId = await client.cartWith({ "p-mouse": 2 });
    expect((await client.checkout(cartId, { key: "key-1" })).status()).toBe(201);
    const before = await captureState(client);

    await expectApiError(await client.checkout(cartId, { key: "key-2" }), 409, "CART_ALREADY_CHECKED_OUT");

    await expectNoSideEffects(client, before);
    expect(await client.orders()).toHaveLength(1);
  });
});

test.describe("Orders", () => {
  test("an unknown order returns ORDER_NOT_FOUND", async ({ client }) => {
    await expectApiError(await client.getOrder("ord_missing"), 404, "ORDER_NOT_FOUND");
  });
});
