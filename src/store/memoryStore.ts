import type { Cart, Order, Product } from "../domain/types.js";
import type { IdempotencyRecord } from "../services/idempotency.js";

/**
 * All application state lives here. One instance per createApp() call.
 * Swapping this class for a database-backed one is the only change needed
 * to move off in-memory storage.
 */
export class MemoryStore {
  readonly products = new Map<string, Product>();
  readonly carts = new Map<string, Cart>();
  readonly orders = new Map<string, Order>();
  /** Idempotency-Key -> record of the successful checkout it produced. */
  readonly idempotency = new Map<string, IdempotencyRecord>();

  constructor(seed: readonly Product[]) {
    for (const p of seed) {
      // Copy each product so mutating stock never changes the shared seed object.
      this.products.set(p.id, { ...p });
    }
  }
}
