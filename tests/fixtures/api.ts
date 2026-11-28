import { test as base, request, type APIRequestContext } from "@playwright/test";
import type { AddressInfo } from "node:net";
import { createApp } from "../../src/app.js";
import { CommerceClient } from "../support/client.js";

type ApiFixtures = {
  /** Raw HTTP client pointed at a fresh, private API instance for this test only. */
  api: APIRequestContext;
  /** Typed client built on top of `api`. Prefer this in specs. */
  client: CommerceClient;
};

export const test = base.extend<ApiFixtures>({
  api: async ({}, use) => {
    // 1. SETUP: new app = new in-memory state. Port 0 lets the OS pick a free port,
    //    so parallel tests never collide.
    const server = createApp().listen(0);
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
});

export { expect } from "@playwright/test";
