import type { APIRequestContext, APIResponse } from "@playwright/test";

/**
 * Thin, typed wrapper over the HTTP API so specs read like scenarios.
 * It returns raw responses on purpose: tests decide what to assert,
 * and negative tests need the status code and error body.
 */
export class CommerceClient {
  constructor(private readonly api: APIRequestContext) {}

  listProducts(): Promise<APIResponse> {
    return this.api.get("/products");
  }

  createCart(): Promise<APIResponse> {
    return this.api.post("/carts");
  }

  getCart(cartId: string): Promise<APIResponse> {
    return this.api.get(`/carts/${cartId}`);
  }

  /** `body` is `unknown` so negative tests can send anything, e.g. { quantity: "2" }. */
  setItem(cartId: string, productId: string, body: unknown): Promise<APIResponse> {
    return this.api.put(`/carts/${cartId}/items/${productId}`, { data: body });
  }

  removeItem(cartId: string, productId: string): Promise<APIResponse> {
    return this.api.delete(`/carts/${cartId}/items/${productId}`);
  }

  // ---- Convenience helpers for test setup (they assert success, so setup failures are obvious) ----

  async newCartId(): Promise<string> {
    const res = await this.createCart();
    if (res.status() !== 201) throw new Error(`createCart failed: ${res.status()} ${await res.text()}`);
    return (await res.json()).id;
  }

  async stockOf(): Promise<Record<string, number>> {
    const res = await this.listProducts();
    if (!res.ok()) throw new Error(`listProducts failed: ${res.status()}`);
    const { products } = await res.json();
    return Object.fromEntries(products.map((p: { id: string; stock: number }) => [p.id, p.stock]));
  }
}
