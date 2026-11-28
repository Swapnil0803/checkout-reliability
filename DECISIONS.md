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
| same payload | **same response as the original**: `201` + the original order body, header `Idempotent-Replayed: true`. No stock change, no new order |
| different payload | `422 IDEMPOTENCY_KEY_REUSED`. No stock change, no new order |
- **Why a replay returns 201, not 200:** the client retrying after a timeout never saw the first response. Returning exactly the same status and body means its code follows the same path. This matches Stripe and the IETF Idempotency-Key draft. (An earlier draft of this file said 200; changed after review.)
- **Payload comparison:** SHA-256 of the canonical JSON of the validated body (object keys sorted at every level), so formatting and key order do not matter.
- **422 vs 400:** 422 follows the IETF draft; Stripe uses 400. Both are defensible.
- **Order of checks:** key present (400) -> body valid (400) -> key lookup (replay or 422) -> checkout. The lookup runs before the cart status check, so a retry of a successful checkout replays instead of returning `CART_ALREADY_CHECKED_OUT`.
- **Concurrent requests with the same key:** not a risk here, because lookup -> checkout -> save is one synchronous block. A multi-process deployment would need an atomic "insert key if absent" in a shared store (e.g. a unique index or Redis `SET NX`) and a `409` for a request still in progress.
- **Defence in depth:** even if the idempotency layer failed, the cart lock (D4) stops a second order for the same cart.
- **Known gaps:** keys never expire, and keys are global, not scoped per client (there is no authentication).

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

## D14. Concurrency tests guard the synchronous critical section
- **Tests:** 10 simultaneous same-key retries; 10 carts racing for 1 unit; 8 carts racing for 5 units; one cart checked out with 5 keys at once.
- **Why they pass today:** check -> deduct -> save-key is one synchronous block (D1, D3).
- **Why they exist:** the most likely future change is adding an `await` (a database or cache call) inside that block. A planted `await` between "check stock" and "deduct stock" made all 4 tests fail (10 orders from one key, stock driven to -9) while every sequential test still passed.
- **Limit:** they test one process. They cannot prove safety across multiple server instances (see D3).

## D15. One smoke test runs the real server process
- `smoke.real-server.spec.ts` starts `src/server.ts` as a child process on `PORT=0` and runs health -> products -> cart -> checkout -> replay against it.
- **Why:** closes the D10 trade-off. Everything else runs in-process; this proves the actual start command works.
- The server stops gracefully on SIGINT/SIGTERM.

## D16. Regression proof uses git patches, not defect flags
- **Choice:** each defect is a `.patch` in `regression/patches/`. `npm run test:regression` runs a clean baseline, then applies each patch, runs the full suite, reverts, checks `src/` is clean, and finishes with a clean rerun. It writes `regression/REGRESSION_REPORT.md` and per-run evidence in `regression/evidence/`.
- **Why not `if (process.env.DEFECT)` switches:** defect code would ship in production, and a misconfigured environment could switch it on.
- **"Caught" is defined up front:** each defect lists the test(s) that must fail (`regression/defects.ts`). Failing some other test does not count.
- **Safety:** the runner refuses to start if `src/` has uncommitted changes, and always reverts in a `finally` block.
- **Finding:** the stock invariant flagged D01 and D04 but **not** D03 (duplicate order). A duplicate order deducts stock *and* records the order, so units are conserved. Duplicates are caught by the order-count and order-id assertions instead. The invariant and the example tests catch different kinds of bug, which is why both exist.
