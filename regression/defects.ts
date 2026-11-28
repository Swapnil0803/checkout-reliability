/**
 * Catalogue of realistic defects used to prove the suite catches regressions.
 * Each entry names a patch in ./patches and the test(s) that MUST fail when it is applied.
 * A defect counts as CAUGHT only if every one of its `mustFail` tests fails.
 */
export type Defect = {
  id: string;
  patch: string;
  title: string;
  risk: string;
  /** Substrings of full test titles ("describe › test") that must fail. */
  mustFail: string[];
};

export const DEFECTS: Defect[] = [
  {
    id: "D01",
    patch: "01-deduct-before-validating-all-items.patch",
    title: "Stock deducted for earlier items before later items are validated",
    risk: "A failed checkout leaves stock deducted with no order (the brief's first release blocker).",
    mustFail: ["multi-item checkout with one product short (short item last)"],
  },
  {
    id: "D02",
    patch: "02-key-reuse-ignores-payload.patch",
    title: "Idempotency key reuse with a different payload is not detected",
    risk: "A client bug that reuses a key silently gets someone else's order back instead of an error.",
    mustFail: ["same key + different payload › is rejected with 422"],
  },
  {
    id: "D03",
    patch: "03-retry-creates-duplicate-order.patch",
    title: "A retry after a timeout creates a second order",
    risk: "Customer is charged twice and stock is deducted twice (the brief's second release blocker).",
    mustFail: ["same key + same payload › returns the original order and deducts stock only once"],
  },
  {
    id: "D04",
    patch: "04-race-between-check-and-deduct.patch",
    title: "Async call between stock check and stock deduction (race condition)",
    risk: "Under concurrent load the last unit is sold many times and stock goes negative.",
    mustFail: ["10 carts racing for the last unit", "10 simultaneous retries with the same key"],
  },
  {
    id: "D05",
    patch: "05-rejected-checkout-burns-key.patch",
    title: "Idempotency key stored before the checkout outcome is known",
    risk: "After an out-of-stock rejection the customer can never complete the purchase with that key.",
    mustFail: ["a rejected checkout does not store the key"],
  },
];
