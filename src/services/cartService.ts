import { randomUUID } from "node:crypto";
import type { Cart } from "../domain/types.js";
import { ApiError } from "../http/errors.js";
import type { MemoryStore } from "../store/memoryStore.js";

/** Business rules for carts. No HTTP here, so it can be tested or reused on its own. */
export class CartService {
  constructor(private readonly store: MemoryStore) {}

  create(): Cart {
    const cart: Cart = { id: `cart_${randomUUID()}`, status: "open", items: new Map() };
    this.store.carts.set(cart.id, cart);
    return cart;
  }

  get(cartId: string): Cart {
    const cart = this.store.carts.get(cartId);
    if (!cart) throw new ApiError(404, "CART_NOT_FOUND", `Cart ${cartId} not found`);
    return cart;
  }

  /**
   * Set (not add) the quantity. PUT semantics: retrying gives the same result. See D6.
   * Stock is NOT checked here, only at checkout. See D7.
   */
  setItem(cartId: string, productId: string, quantity: number): Cart {
    const cart = this.getOpen(cartId);
    this.requireProduct(productId);
    cart.items.set(productId, quantity);
    return cart;
  }

  /** Idempotent: removing an item that is not in the cart still succeeds. */
  removeItem(cartId: string, productId: string): Cart {
    const cart = this.getOpen(cartId);
    cart.items.delete(productId);
    return cart;
  }

  /** A checked-out cart can never change. See D4. */
  private getOpen(cartId: string): Cart {
    const cart = this.get(cartId);
    if (cart.status !== "open") {
      throw new ApiError(409, "CART_LOCKED", `Cart ${cartId} has already been checked out`);
    }
    return cart;
  }

  private requireProduct(productId: string): void {
    if (!this.store.products.has(productId)) {
      throw new ApiError(404, "PRODUCT_NOT_FOUND", `Product ${productId} not found`);
    }
  }
}

/** Convert the internal Map to plain JSON for responses. */
export function toCartResponse(cart: Cart) {
  return {
    id: cart.id,
    status: cart.status,
    items: [...cart.items].map(([productId, quantity]) => ({ productId, quantity })),
  };
}
