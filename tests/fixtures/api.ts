import { test as base, request, type APIRequestContext } from "@playwright/test";
import type { AddressInfo } from "node:net";
import { createApp } from "../../src/app.js";
import type { Product } from "../../src/domain/types.js";
import { DEFAULT_SEED } from "../../src/seed.js";
import { CommerceClient } from "../support/client.js";
import { expectStockConserved } from "../support/invariants.js";

type ApiFixtures = {
  /** Starting catalogue. Override per file or describe block with test.use({ seed: [...] }). */
  seed: readonly Product[];
  /** Raw HTTP client pointed at a fresh, private API instance for this test only. */
  api: APIRequestContext;
  /** Typed client built on top of `api`. Prefer this in specs. */
  client: CommerceClient;
  /** Runs automatically for every test that uses the API. Checks stock conservation in teardown. */
  stockInvariant: void;
};

export const test = base.extend<ApiFixtures>({
  seed: [DEFAULT_SEED, { option: true }],

  api: async ({ seed }, use) => {
    // 1. SETUP: new app = new in-memory state. Port 0 lets the OS pick a free port,
    //    so parallel tests never collide.
    const server = createApp({ seed }).listen(0);
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const { port } = server.address() as AddressInfo;

    const api = await request.newContext({ baseURL: `http://127.0.0.1:${port}` });

    // 2. Hand the client to the test.
    await use(api);

    // 3. TEARDOWN: runs even if the test failed.
    await api.dispose();
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  },

  // Depends on `api`, so it shares the same isolated server.
  client: async ({ api }, use) => {
    await use(new CommerceClient(api));
  },

  // `auto: true` = runs for every test without the test asking for it.
  // Code after `use()` runs after the test body, while the server is still up.
  stockInvariant: [
    async ({ client, seed }, use) => {
      await use();
      await expectStockConserved(client, seed);
    },
    { auto: true },
  ],
});

export { expect } from "@playwright/test";
