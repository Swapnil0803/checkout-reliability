import { test, expect } from "../fixtures/api.js";
import { expectApiError } from "../support/assertions.js";

test.describe("Cart", () => {
  test("a new cart is open and empty", async ({ client }) => {
    const res = await client.createCart();

    expect(res.status()).toBe(201);
    const cart = await res.json();
    expect(cart).toEqual({ id: expect.stringMatching(/^cart_/), status: "open", items: [] });
  });

  test("PUT sets the quantity rather than adding to it (D6)", async ({ client }) => {
    const cartId = await client.newCartId();

    await client.setItem(cartId, "p-mouse", { quantity: 2 });
    const res = await client.setItem(cartId, "p-mouse", { quantity: 2 }); // retry of the same request

    expect(res.status()).toBe(200);
    expect((await res.json()).items).toEqual([{ productId: "p-mouse", quantity: 2 }]);
  });

  test("PUT updates an existing line to a new quantity", async ({ client }) => {
    const cartId = await client.newCartId();
    await client.setItem(cartId, "p-mouse", { quantity: 2 });
    await client.setItem(cartId, "p-mouse", { quantity: 4 });

    const cart = await (await client.getCart(cartId)).json();
    expect(cart.items).toEqual([{ productId: "p-mouse", quantity: 4 }]);
  });

  test("holds multiple products", async ({ client }) => {
    const cartId = await client.newCartId();
    await client.setItem(cartId, "p-keyboard", { quantity: 1 });
    await client.setItem(cartId, "p-mouse", { quantity: 3 });

    const cart = await (await client.getCart(cartId)).json();
    expect(cart.items).toEqual([
      { productId: "p-keyboard", quantity: 1 },
      { productId: "p-mouse", quantity: 3 },
    ]);
  });

  test("accepts a quantity above current stock; stock is enforced at checkout (D7)", async ({ client }) => {
    const cartId = await client.newCartId();
    const res = await client.setItem(cartId, "p-cable", { quantity: 50 }); // stock is 1

    expect(res.status()).toBe(200);
    expect(await client.stockOf()).toMatchObject({ "p-cable": 1 }); // adding to cart never touches stock
  });

  test("removes an item, and removing it again still succeeds", async ({ client }) => {
    const cartId = await client.newCartId();
    await client.setItem(cartId, "p-mouse", { quantity: 1 });

    expect((await client.removeItem(cartId, "p-mouse")).status()).toBe(200);
    const again = await client.removeItem(cartId, "p-mouse");

    expect(again.status()).toBe(200);
    expect((await again.json()).items).toEqual([]);
  });

  test.describe("rejects invalid quantities and leaves the cart unchanged", () => {
    const invalid: Array<[label: string, body: unknown]> = [
      ["zero", { quantity: 0 }],
      ["negative", { quantity: -1 }],
      ["decimal", { quantity: 1.5 }],
      ["numeric string", { quantity: "2" }],
      ["null", { quantity: null }],
      ["boolean", { quantity: true }],
      ["array", { quantity: [2] }],
      ["above MAX_SAFE_INTEGER", { quantity: Number.MAX_SAFE_INTEGER + 1 }],
      ["missing", {}],
    ];

    for (const [label, body] of invalid) {
      test(`quantity: ${label}`, async ({ client }) => {
        const cartId = await client.newCartId();
        await client.setItem(cartId, "p-mouse", { quantity: 2 }); // known good state

        const res = await client.setItem(cartId, "p-mouse", body);

        await expectApiError(res, 400, "INVALID_QUANTITY");
        // The real proof: the earlier valid quantity survived the bad request.
        const cart = await (await client.getCart(cartId)).json();
        expect(cart.items).toEqual([{ productId: "p-mouse", quantity: 2 }]);
      });
    }
  });

  test("rejects unknown fields so typos fail loudly", async ({ client }) => {
    const cartId = await client.newCartId();
    const res = await client.setItem(cartId, "p-mouse", { quantity: 1, qty: 1 });

    await expectApiError(res, 400, "VALIDATION_ERROR");
    expect((await (await client.getCart(cartId)).json()).items).toEqual([]);
  });

  test("rejects an unknown product", async ({ client }) => {
    const cartId = await client.newCartId();
    await expectApiError(await client.setItem(cartId, "p-does-not-exist", { quantity: 1 }), 404, "PRODUCT_NOT_FOUND");
    expect((await (await client.getCart(cartId)).json()).items).toEqual([]);
  });

  test("rejects an unknown cart", async ({ client }) => {
    await expectApiError(await client.getCart("cart_missing"), 404, "CART_NOT_FOUND");
    await expectApiError(await client.setItem("cart_missing", "p-mouse", { quantity: 1 }), 404, "CART_NOT_FOUND");
  });
});

test.describe("Error contract", () => {
  test("malformed JSON returns INVALID_JSON", async ({ api, client }) => {
    const cartId = await client.newCartId();
    const res = await api.put(`/carts/${cartId}/items/p-mouse`, {
      headers: { "content-type": "application/json" },
      data: "{ not json",
    });
    await expectApiError(res, 400, "INVALID_JSON");
  });

  test("unknown route returns ROUTE_NOT_FOUND in the same error shape", async ({ api }) => {
    await expectApiError(await api.get("/nope"), 404, "ROUTE_NOT_FOUND");
  });
});
