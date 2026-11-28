import { test, expect } from "../fixtures/api.js";

test("health endpoint responds on an isolated server", async ({ api }) => {
  const res = await api.get("/health");
  expect(res.status()).toBe(200);
  expect(await res.json()).toEqual({ status: "ok" });
});
