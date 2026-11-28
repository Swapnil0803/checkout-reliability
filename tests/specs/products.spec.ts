import { DEFAULT_SEED } from "../../src/seed.js";
import { test, expect } from "../fixtures/api.js";

test.describe("Products", () => {
  test("lists the seeded catalogue with available stock", async ({ client }) => {
    const res = await client.listProducts();

    expect(res.status()).toBe(200);
    const { products } = await res.json();
    expect(products).toEqual(DEFAULT_SEED);
  });

  test("every product exposes integer price and stock", async ({ client }) => {
    const { products } = await (await client.listProducts()).json();

    expect(products.length).toBeGreaterThanOrEqual(2); // brief: at least two products
    for (const p of products) {
      expect(Number.isSafeInteger(p.priceMinor), `${p.id} price`).toBe(true);
      expect(Number.isSafeInteger(p.stock), `${p.id} stock`).toBe(true);
    }
  });
});
