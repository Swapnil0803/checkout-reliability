import type { Product } from "./domain/types.js";

/**
 * Deterministic starting catalogue. Every test starts from exactly this state.
 * Stock levels are chosen to make edge cases easy to hit:
 *  - keyboard: plenty of stock
 *  - mouse: small stock, good for "exact limit" and "one over" tests
 *  - cable: a single unit, good for "last item" tests
 */
export const DEFAULT_SEED: readonly Product[] = Object.freeze([
  { id: "p-keyboard", name: "Mechanical Keyboard", priceMinor: 349_900, stock: 10 },
  { id: "p-mouse", name: "Wireless Mouse", priceMinor: 129_900, stock: 5 },
  { id: "p-cable", name: "USB-C Cable", priceMinor: 49_900, stock: 1 },
]);
