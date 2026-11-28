import { randomUUID } from "node:crypto";
import type { APIRequestContext, APIResponse } from "@playwright/test";

export type OrderLine = { productId: string; name: string; unitPriceMinor: number; quantity: number; lineTotalMinor: number };
export type Order = { id: string; cartId: string; lines: OrderLine[]; totalMinor: number; createdAt: string };

/** Pass `NO_KEY` to send a checkout without the Idempotency-Key header. */
export const NO_KEY = Symbol("no-idempotency-key");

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

  /**
   * `key` defaults to a fresh UUID, so every call is a new checkout unless a test
   * deliberately reuses a key. `body` defaults to { cartId }.
   */
  checkout(cartId: string, opts: { key?: string | typeof NO_KEY; body?: unknown } = {}): Promise<APIResponse> {
    const key = opts.key ?? randomUUID();
    return this.api.post("/checkout", {
      headers: key === NO_KEY ? {} : { "Idempotency-Key": key },
      data: opts.body ?? { cartId },
    });
  }

  getOrder(orderId: string): Promise<APIResponse> {
    return this.api.get(`/orders/${orderId}`);
  }

  listOrders(): Promise<APIResponse> {
    return this.api.get("/orders");
  }

  // ---- Setup / state helpers (they throw on failure, so broken setup is obvious) ----

  async newCartId(): Promise<string> {
    const res = await this.createCart();
    if (res.status() !== 201) throw new Error(`createCart failed: ${res.status()} ${await res.text()}`);
    return (await res.json()).id;
  }

  /** Create a cart and fill it, e.g. cartWith({ "p-mouse": 2, "p-keyboard": 1 }). Order is preserved. */
  async cartWith(items: Record<string, number>): Promise<string> {
    const cartId = await this.newCartId();
    for (const [productId, quantity] of Object.entries(items)) {
      const res = await this.setItem(cartId, productId, { quantity });
      if (!res.ok()) throw new Error(`setItem ${productId} failed: ${res.status()} ${await res.text()}`);
    }
    return cartId;
  }

  async stockOf(): Promise<Record<string, number>> {
    const res = await this.listProducts();
    if (!res.ok()) throw new Error(`listProducts failed: ${res.status()}`);
    const { products } = await res.json();
    return Object.fromEntries(products.map((p: { id: string; stock: number }) => [p.id, p.stock]));
  }

  async orders(): Promise<Order[]> {
    const res = await this.listOrders();
    if (!res.ok()) throw new Error(`listOrders failed: ${res.status()}`);
    return (await res.json()).orders;
  }
}
