# Design Decisions

Each decision lists what we chose, why, and what we gave up.

## D1. Checkout is atomic: validate everything, then mutate
- **Choice:** Phase 1 checks every cart line against stock and writes nothing. Phase 2 deducts stock and creates the order. There is no `await` between the phases.
- **Why:** A failed checkout must leave all stock unchanged. Node runs JavaScript on one thread, so a synchronous block cannot be interleaved by another request.
- **Trade-off:** This works only in a single process. With a real database we would need a transaction (or `SELECT ... FOR UPDATE`) to get the same guarantee.

## D2. Idempotency-Key header is required on checkout
- **Choice:** Missing key → `400 IDEMPOTENCY_KEY_REQUIRED`.
- **Why:** A checkout without a key is exactly the duplicate-order risk this release is about.

## D3. Retry rules
| Same key + ... | Result |
|---|---|
| same payload | `200`, original order returned, header `Idempotent-Replayed: true`, no stock change |
| different payload | `422 IDEMPOTENCY_KEY_REUSED`, no stock change, no new order |
- **Payload comparison:** SHA-256 of the canonical JSON request body (key order normalised).
- **422 vs 400:** 422 follows the IETF draft for the Idempotency-Key header; Stripe uses 400. Both are defensible.

## D4. A successful checkout locks the cart
- **Problem:** The checkout body is `{ cartId }`. If the cart's items change after checkout, a retry sends an identical body but means a different purchase. Should it replay the old order or not?
- **Choice:** After a successful checkout the cart status becomes `checked_out`. Any later edit returns `409 CART_LOCKED`. A new purchase needs a new cart.
- **Why:** This matches real commerce (a cart turns into an order). Because the cart can never change after it is checked out, "same body" really does mean "same purchase", so the replay is always correct.
- **Rejected alternatives:**
  - Fingerprint the cart contents as well as the body: works, but it still lets a used cart be modified, which hides the real issue.
  - Send items directly in the checkout body: makes the cart pointless, and the brief requires a cart.

## D5. Rejected checkouts do not store the idempotency key
- **Choice:** If checkout fails validation (e.g. insufficient stock), nothing is stored. The same key can be retried later and is evaluated fresh.
- **Why:** A rejected checkout changed nothing, so re-evaluating it is safe, and it lets a client retry after a restock. Stripe also does not cache validation failures.

## D6. Cart items use PUT with "set" semantics
- **Choice:** `PUT /carts/:cartId/items/:productId { quantity }` sets the quantity; it does not add to it.
- **Why:** PUT is idempotent. A retried "add 2" would become 4; a retried "set to 2" stays 2.
- `DELETE` is idempotent too: removing an item that is not in the cart still returns `200`.
- Carts are created with `POST /carts`; the server generates the ID.
- Unknown body fields are rejected (`400 VALIDATION_ERROR`), so `{ "qty": 2 }` fails instead of being silently ignored.

## D7. Stock is checked at checkout, not when items are added to the cart
- **Why:** Stock can change between adding to the cart and checking out, so only the check at checkout counts. The brief also requires it.

## D8. Quantities must be positive safe integers, with no type coercion
- `0`, `-1`, `1.5`, `"2"`, `null`, missing, and values above `Number.MAX_SAFE_INTEGER` → `400 INVALID_QUANTITY`.

## D9. Money is stored in integer minor units (paise)
- **Why:** Floating-point maths gives wrong results (`0.1 + 0.2 !== 0.3`).

## D10. Test isolation: a fresh server for every test
- **Choice:** `createApp()` is a factory. A Playwright fixture starts a new instance on port 0 for each test and closes it afterwards.
- **Why:** No shared state, so tests can run in parallel, and production code needs no test-only reset endpoint.
- **Trade-off:** Tests run the app in-process rather than the `npm start` process. One smoke test covers the real start command.

## D11. Insufficient stock returns 409 and lists every short product
- **Choice:** `409 INSUFFICIENT_STOCK` with `details: [{ productId, requested, available }]` for **all** short lines, not just the first.
- **Why 409:** the request is well-formed; it conflicts with the current state of the stock. (400 is for malformed input.)
- **Why all lines:** the client can fix the whole cart in one round trip.
- An already checked-out cart returns `409 CART_ALREADY_CHECKED_OUT` when checked out again with a new key, so it can never create a second order.

## D12. Orders snapshot name and price at purchase time
- Order lines store `name` and `unitPriceMinor`, so later catalogue changes never rewrite past orders.

## D13. Stock-conservation invariant checked after every test
- **Rule:** for each product, `seeded stock == current stock + units in all orders`, and stock is never negative.
- **How:** an `auto` Playwright fixture runs the check in teardown for every test.
- **Why:** example-based assertions only catch the bugs a test was written for. The invariant catches any bug that creates or loses units, wherever it is.
- **Evidence:** a planted bug in the cart code (not checkout) failed 26 tests through the invariant alone.
