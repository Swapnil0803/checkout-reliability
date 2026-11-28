import express, { type Express } from "express";
import type { Product } from "./domain/types.js";
import { errorHandler, notFoundRoute } from "./http/errors.js";
import { buildRoutes } from "./http/routes.js";
import { DEFAULT_SEED } from "./seed.js";
import { MemoryStore } from "./store/memoryStore.js";

export type AppOptions = {
  /** Starting catalogue. Tests can pass their own; defaults to DEFAULT_SEED. */
  seed?: readonly Product[];
};

/**
 * App factory: builds a brand-new app with its own state every time it is called.
 * Tests call this once per test so no two tests ever share data. See D10.
 */
export function createApp(options: AppOptions = {}): Express {
  const store = new MemoryStore(options.seed ?? DEFAULT_SEED);

  const app = express();
  app.use(express.json());

  app.get("/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  app.use(buildRoutes(store));

  // These two must come last: unknown routes, then the single error formatter.
  app.use(notFoundRoute);
  app.use(errorHandler);

  return app;
}
