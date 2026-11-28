import { randomUUID } from "node:crypto";
import type { Order, OrderLine } from "../domain/types.js";
import { ApiError } from "../http/errors.js";
import type { MemoryStore } from "../store/memoryStore.js";
import type { CartService } from "./cartService.js";

type Shortage = { productId: string; requested: number; available: number };

/**
 * Checkout is all-or-nothing (DECISIONS.md D1).
 *
 *   Phase 1 - VALIDATE: read only. Check every line. Collect every problem.
 *   Phase 2 - COMMIT:   write. Deduct stock, create the order, lock the cart.
 *
 * Both phases are synchronous with no `await` between them. Node runs one piece of
 * JavaScript at a time, so no other request can change stock in the middle.
 */
export class CheckoutService {
  constructor(
    private readonly store: MemoryStore,
    private readonly carts: CartService,
  ) {}

  checkout(cartId: string): Order {
    const cart = this.carts.get(cartId);

    if (cart.status === "checked_out") {
      throw new ApiError(409, "CART_ALREADY_CHECKED_OUT", `Cart ${cartId} has already been checked out`);
    }
    if (cart.items.size === 0) {
      throw new ApiError(400, "EMPTY_CART", "Cannot check out an empty cart");
    }

    // ---------- Phase 1: VALIDATE (no writes) ----------
    const lines: OrderLine[] = [];
    const shortages: Shortage[] = [];

    for (const [productId, quantity] of cart.items) {
      const product = this.store.products.get(productId);
      if (!product) {
        throw new ApiError(404, "PRODUCT_NOT_FOUND", `Product ${productId} not found`);
      }
      if (quantity > product.stock) {
        // Keep going: report every short item, not just the first.
        shortages.push({ productId, requested: quantity, available: product.stock });
        continue;
      }
      lines.push({
        productId,
        name: product.name, // snapshot: later catalogue changes must not rewrite past orders
        unitPriceMinor: product.priceMinor,
        quantity,
        lineTotalMinor: product.priceMinor * quantity,
      });
    }

    if (shortages.length > 0) {
      throw new ApiError(409, "INSUFFICIENT_STOCK", "One or more items cannot be fulfilled", shortages);
    }

    // ---------- Phase 2: COMMIT (only reached when everything is valid) ----------
    for (const line of lines) {
      this.store.products.get(line.productId)!.stock -= line.quantity;
    }

    const order: Order = {
      id: `ord_${randomUUID()}`,
      cartId,
      lines,
      totalMinor: lines.reduce((sum, l) => sum + l.lineTotalMinor, 0),
      createdAt: new Date().toISOString(),
    };
    this.store.orders.set(order.id, order);
    cart.status = "checked_out";

    return order;
  }

  getOrder(orderId: string): Order {
    const order = this.store.orders.get(orderId);
    if (!order) throw new ApiError(404, "ORDER_NOT_FOUND", `Order ${orderId} not found`);
    return order;
  }

  listOrders(): Order[] {
    return [...this.store.orders.values()];
  }
}
