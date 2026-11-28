import { Router } from "express";
import { CartService, toCartResponse } from "../services/cartService.js";
import { CheckoutService } from "../services/checkoutService.js";
import type { MemoryStore } from "../store/memoryStore.js";
import { checkoutBody, parseBody, requireIdempotencyKey, setCartItemBody } from "./validation.js";

/** Routes are thin: parse input, call a service, shape the response. */
export function buildRoutes(store: MemoryStore): Router {
  const router = Router();
  const carts = new CartService(store);
  const checkout = new CheckoutService(store, carts);

  router.get("/products", (_req, res) => {
    res.json({ products: [...store.products.values()] });
  });

  router.post("/carts", (_req, res) => {
    res.status(201).json(toCartResponse(carts.create()));
  });

  router.get("/carts/:cartId", (req, res) => {
    res.json(toCartResponse(carts.get(req.params.cartId)));
  });

  router.put("/carts/:cartId/items/:productId", (req, res) => {
    const { quantity } = parseBody(setCartItemBody, req.body);
    const cart = carts.setItem(req.params.cartId, req.params.productId, quantity);
    res.json(toCartResponse(cart));
  });

  router.delete("/carts/:cartId/items/:productId", (req, res) => {
    res.json(toCartResponse(carts.removeItem(req.params.cartId, req.params.productId)));
  });

  router.post("/checkout", (req, res) => {
    // Validated now; used for retry handling in Module 4.
    requireIdempotencyKey(req.get("Idempotency-Key"));
    const { cartId } = parseBody(checkoutBody, req.body);
    res.status(201).json(checkout.checkout(cartId));
  });

  router.get("/orders", (_req, res) => {
    res.json({ orders: checkout.listOrders() });
  });

  router.get("/orders/:orderId", (req, res) => {
    res.json(checkout.getOrder(req.params.orderId));
  });

  return router;
}
