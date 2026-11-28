import express, { type Express } from "express";

/**
 * App factory: builds a brand-new app with its own state every time it is called.
 * Tests call this once per test so no two tests ever share data.
 * server.ts calls it once for normal running.
 */
export function createApp(): Express {
  const app = express();
  app.use(express.json());

  app.get("/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  return app;
}
