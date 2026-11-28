# Release Readiness: Checkout Service

## Recommendation: SHIP, as a single-instance service

Both release blockers are fixed, and the tests prove it by checking stock and orders, not just HTTP status codes.

| Release blocker | Status | Evidence |
|---|---|---|
| A failed checkout deducts stock without creating an order | **Fixed** | Partial-shortage tests (short item first *and* last) assert both products' stock and an empty order list. The stock-conservation invariant runs after every test. Defect D01 (the bug itself) is caught. |
| A retry after a timeout creates a duplicate order | **Fixed** | Same-key retries return the original order id, the order count stays 1, and stock is deducted once. This holds for 5 sequential and 10 simultaneous retries. Defect D03 (the bug itself) is caught. |

**What this recommendation rests on**
- 60 automated tests pass: `npm test`.
- 5 of 5 realistic defects are caught by the test written for each one, and the code is restored and passes again afterwards: `npm run test:regression` → `regression/REGRESSION_REPORT.md`.
- Every test starts from a fresh server with a known seed, runs in parallel, and has retries disabled, so a pass is not luck.

## The condition on that recommendation

**Do NOT ship this build to more than one server instance, or with a persistent database, without the changes below.** These gaps don't affect a single-instance release, but each one would become a release blocker under that change:

| # | Gap | Why it matters | Blocks |
|---|---|---|---|
| G1 | **Concurrency safety is proven only within one process.** Checkout is safe because check → deduct → save-key is one synchronous block in one Node process (D1, D3). | Two instances could both pass the stock check, or both find an idempotency key "unused", at the same moment, which means overselling or duplicate orders. Needs an atomic shared store: a DB transaction with row locks or a conditional update, and a unique constraint or Redis `SET NX` on the key. | Horizontal scaling |
| G2 | **State is in memory.** | A restart loses orders and idempotency records. A retry that arrives after a restart would create a duplicate order. | Any real deployment |
| G3 | **Idempotency keys never expire and are global**, not scoped per client (there is no authentication). | Memory grows without limit. In theory two clients could collide on a key. | Production traffic |
| G4 | **No load or performance testing.** The concurrency tests use 5–10 parallel requests to check correctness, not throughput. | Latency and capacity are unknown. | High-traffic launch |

## Coverage gaps that do not change the decision

- **The regression proof is targeted, not exhaustive.** 5 hand-picked defects aimed at the two blockers, not full mutation testing (e.g. Stryker). It proves the key tests have teeth. It does not prove that every line is covered.
- **No HTTP-level code-coverage report.** Coverage is argued by requirement → test mapping (see the README) rather than measured as a line percentage.
- **Untested inputs:** request bodies above Express's default 100 KB limit, and very large carts. Behaviour comes from Express defaults and is not asserted.
- **Replay returns the stored order rather than stored response bytes.** This is equivalent today because orders never change after creation. If orders gain mutable fields (status, shipping), replays should store and return the original response body.
- **Environments verified:** Linux, Node 22 (local and GitHub Actions CI).

## What would flip the verdict to DO NOT SHIP
- Any baseline test failing, or any defect in `regression/defects.ts` reported as `MISSED`.
- Deploying to more than one instance before G1 is fixed.
