# Checkout Reliability & Release Readiness

A minimal commerce API (TypeScript + Express) with **atomic checkout** and **idempotent retries**, plus an automated API test suite (Playwright) that proves what happened to **stock and orders**, not just what the HTTP response said.

## At a glance

| | |
|---|---|
| **Verdict** | **SHIP as a single-instance service.** Do not scale to multiple instances without a shared atomic store. See [RELEASE_READINESS.md](RELEASE_READINESS.md) |
| **Tests** | 60 automated tests, all passing, each on its own fresh server |
| **Regression proof** | 5 of 5 realistic defects caught by the tests aimed at them; restored code passes again. See [regression/REGRESSION_REPORT.md](regression/REGRESSION_REPORT.md) |
| **Distinctive checks** | A stock-conservation invariant runs automatically after **every** test · concurrency races · a smoke test against the real server process |
| **Design reasoning** | 16 recorded decisions with trade-offs: [DECISIONS.md](DECISIONS.md) |

```bash
npm ci                    # install exact locked dependencies
npm test                  # run the full suite (single documented command)
npm run test:regression   # prove the suite catches regressions
```

---

## Setup

**Requirements:** Node.js 20 or newer, and Git. No browser download is needed: the tests use Playwright's API testing, not a browser.

```bash
git clone <this repo>
cd checkout-reliability
npm ci
```

| Command | What it does |
|---|---|
| `npm test` | Runs all 60 tests. Writes `reports/html/` and `reports/junit.xml` |
| `npm run test:regression` | Clean baseline → applies each defect patch → full suite → revert → clean rerun. Writes `regression/REGRESSION_REPORT.md` and `regression/evidence/` (needs a clean `src/` in Git) |
| `npm run test:report` | Opens the HTML report from the last `npm test` |
| `npx playwright test --ui` | Interactive mode: run single tests and inspect every request and response |
| `npm run typecheck` | TypeScript strict type check |
| `npm start` | Runs the API on http://localhost:3000 (`PORT` to change) |

---

## API

All money values are integer **paise** (`349900` = ₹3,499.00). Every error has the same shape:
`{ "error": { "code": "INSUFFICIENT_STOCK", "message": "...", "details": [...] } }`

| Method & path | Purpose | Main responses |
|---|---|---|
| `GET /products` | Catalogue with available stock | `200` |
| `POST /carts` | Create an empty cart | `201` |
| `GET /carts/:cartId` | View a cart | `200`, `404 CART_NOT_FOUND` |
| `PUT /carts/:cartId/items/:productId` | **Set** quantity `{ "quantity": 2 }` | `200`, `400 INVALID_QUANTITY`, `404 PRODUCT_NOT_FOUND`, `409 CART_LOCKED` |
| `DELETE /carts/:cartId/items/:productId` | Remove an item (idempotent) | `200`, `409 CART_LOCKED` |
| `POST /checkout` | Header `Idempotency-Key`, body `{ "cartId": "..." }` | `201` + order (header `Idempotent-Replayed: true/false`), `400 IDEMPOTENCY_KEY_REQUIRED`, `400 EMPTY_CART`, `409 INSUFFICIENT_STOCK`, `409 CART_ALREADY_CHECKED_OUT`, `422 IDEMPOTENCY_KEY_REUSED` |
| `GET /orders/:orderId` | Retrieve an order | `200`, `404 ORDER_NOT_FOUND` |
| `GET /orders` | List orders (used to prove no order was created) | `200` |

**Seed catalogue** (`src/seed.ts`), chosen to make edge cases easy to hit: keyboard ×10, mouse ×5, cable ×1.

### Business rules
1. **Quantities** must be positive whole numbers. `0`, `-1`, `1.5`, `"2"`, `null` and values above `MAX_SAFE_INTEGER` are rejected, with no type coercion.
2. **Checkout is all-or-nothing.** Every line is validated before anything is written. If any line is short, nothing changes and every short line is reported.
3. **One order, one deduction.** A successful checkout deducts stock once, creates one order and locks the cart.
4. **Retries:** same key + same payload → the original order (same status and body). Same key + different payload → `422`, with nothing changed. A rejected checkout does not store its key, so the client can fix the cart and retry.

---

## How each requirement is tested

| Requirement in the brief | Test(s) | What is asserted beyond the status code |
|---|---|---|
| Successful multi-item checkout | `checkout.spec.ts` › *multi-item checkout creates one order and deducts each product once* | Exact order lines and total, stock delta per product, untouched product unchanged, exactly one order, GET returns the same order, cart locked |
| Invalid quantities | `cart.spec.ts` › *rejects invalid quantities…* (9 cases) | Error code `INVALID_QUANTITY`, **and the earlier valid quantity is still in the cart** |
| Checkout at the exact stock limit | `checkout.spec.ts` › *checkout at the exact stock limit…* | Stock reaches exactly 0, one order |
| Checkout above available stock | `checkout.spec.ts` › *one unit above available stock…* | `details` names product, requested and available; stock and orders unchanged; cart still open |
| One product short in a multi-item cart | `checkout.spec.ts` › *multi-item checkout with one product short* (short item **last** and **first**) | **Both** products' stock unchanged, order list empty |
| Same key + same payload | `idempotency.spec.ts` › *returns the original order and deducts stock only once* (+3 more) | Same order id and body, order count 1, stock deducted once after **each** request |
| Same key + different payload | `idempotency.spec.ts` › *is rejected with 422…* (+3 more) | `422`, stock unchanged, still one order with the original id, other cart untouched |
| Isolated, repeatable data | `tests/fixtures/api.ts` | Fresh app on an OS-assigned port per test, deterministic seed, `retries: 0`, runs in parallel |
| Prove tests catch a regression | `npm run test:regression` | Required tests fail for each defect; the clean rerun is green |

Beyond the brief: cart lock after checkout, rejected checkouts not storing the key, the replay working on a locked cart, malformed JSON and bodies, concurrency races, fingerprint unit tests, and a real-server smoke test.

---

## Test architecture

```
tests/
  fixtures/api.ts         fresh server per test + automatic stock invariant
  support/client.ts       typed API client (specs read like scenarios)
  support/assertions.ts   expectApiError, captureState, expectNoSideEffects, expectStockDelta
  support/invariants.ts   stock conservation rule
  specs/*.spec.ts         products, cart, checkout, idempotency, concurrency, smoke, unit
```

- **Isolation without a reset endpoint.** `createApp()` is a factory. Each test gets its own instance on port 0, so there is no shared state and no test-only code in production (D10).
- **State assertions everywhere.** Rejection tests capture stock and orders before the request and prove nothing changed afterwards (`expectNoSideEffects`).
- **Stock-conservation invariant.** After every test: `seeded stock = current stock + units in all orders`, and stock ≥ 0. A planted bug in the *cart* code failed 26 tests through this check alone (D13).
- **Error codes, not messages.** Tests assert stable codes such as `INSUFFICIENT_STOCK`, so they don't break when wording changes.
- **Concurrency tests.** Parallel retries and races for the last unit. They guard the synchronous critical section: a planted `await` between check and deduct made all four fail (D14).
- **Real-server smoke test.** Starts `src/server.ts` as a child process and runs a full checkout and replay against it (D15).

## Regression proof

Each defect is a Git patch in `regression/patches/`, so production code contains no defect switches (D16).

| ID | Defect | Tests failed |
|---|---|---|
| D01 | Stock deducted before later items are validated (the brief's example) | 3 |
| D02 | Key reuse with a different payload not detected | 3 |
| D03 | A retry creates a second order | 12 |
| D04 | Async call between stock check and deduction (race) | 4 |
| D05 | Key stored before the checkout outcome is known | 2 |

Full results, failing test names and error output: [regression/REGRESSION_REPORT.md](regression/REGRESSION_REPORT.md) and `regression/evidence/`. The **working-run** evidence is `regression/evidence/00-baseline.txt` and `99-final.txt`, which list all 60 passing tests.

## Project structure

```
src/
  app.ts                  createApp(): app factory with its own in-memory store
  server.ts               entry point for npm start
  seed.ts                 deterministic catalogue
  domain/types.ts         Product, Cart, Order
  store/memoryStore.ts    all state (swap point for a database)
  services/               cartService, checkoutService (atomic + idempotent), idempotency (fingerprint)
  http/                   routes, validation (Zod), errors (single error contract)
tests/                    see Test architecture
regression/               defect patches, catalogue, runner, report, evidence
DECISIONS.md              16 design decisions with trade-offs
RELEASE_READINESS.md      ship / do-not-ship recommendation and coverage gaps
```

## Troubleshooting
- **Windows Firewall prompt during `npm test`:** the smoke test starts a local server. Allowing it is safe; it only listens on your machine.
- **`npm run test:regression` says `src/` has uncommitted changes:** commit or stash first. The runner patches `src/` and must restore it exactly.
- **"Patch does not apply":** usually line endings. `.gitattributes` enforces LF; run `git add --renormalize .` and commit.
