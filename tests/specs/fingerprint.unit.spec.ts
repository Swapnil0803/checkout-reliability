// Pure unit tests: no server needed, so this uses Playwright's base `test`
// (not our API fixture) and the stock invariant does not run here.
import { test, expect } from "@playwright/test";
import { canonicalJson, fingerprint } from "../../src/services/idempotency.js";

test.describe("Request fingerprint (unit)", () => {
  test("key order does not change the fingerprint, at any depth", () => {
    expect(fingerprint({ a: 1, b: { x: 1, y: 2 } })).toBe(fingerprint({ b: { y: 2, x: 1 }, a: 1 }));
  });

  test("any change in content changes the fingerprint", () => {
    const base = fingerprint({ cartId: "cart_1" });
    expect(fingerprint({ cartId: "cart_2" })).not.toBe(base);
    expect(fingerprint({ cartId: "cart_1", extra: true })).not.toBe(base);
    expect(fingerprint({ cartId: 1 })).not.toBe(fingerprint({ cartId: "1" })); // type matters
  });

  test("array order is significant", () => {
    expect(canonicalJson([1, 2])).not.toBe(canonicalJson([2, 1]));
  });

  test("produces compact sorted JSON", () => {
    expect(canonicalJson({ b: [1, { d: 1, c: 2 }], a: null })).toBe('{"a":null,"b":[1,{"c":2,"d":1}]}');
  });
});
