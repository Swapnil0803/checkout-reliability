// Smoke test against the REAL server process (src/server.ts), not the in-process app.
// Every other test uses createApp() directly (D10). This one proves the actual start
// command works: the entry point, port binding, and default seed wiring.
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { test, expect, request } from "@playwright/test";
import { DEFAULT_SEED } from "../../src/seed.js";

function startRealServer(): Promise<{ proc: ChildProcess; baseURL: string }> {
  return new Promise((resolve, reject) => {
    // Same as `npm start`, but launched via node directly so it works on Windows without a shell.
    const proc = spawn(process.execPath, ["--import", "tsx", "src/server.ts"], {
      env: { ...process.env, PORT: "0" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    const timer = setTimeout(() => reject(new Error(`server did not start:\n${output}`)), 15_000);

    const onData = (chunk: Buffer) => {
      output += chunk.toString();
      const match = output.match(/listening on (http:\/\/localhost:\d+)/);
      if (match) {
        clearTimeout(timer);
        resolve({ proc, baseURL: match[1]!.replace("localhost", "127.0.0.1") });
      }
    };
    proc.stdout!.on("data", onData);
    proc.stderr!.on("data", onData);
    proc.on("exit", (code) => reject(new Error(`server exited early (code ${code}):\n${output}`)));
  });
}

test("real server: starts, serves the seed, and handles checkout + replay end to end", async () => {
  const { proc, baseURL } = await startRealServer();
  const api = await request.newContext({ baseURL });

  try {
    expect((await api.get("/health")).status()).toBe(200);
    expect((await (await api.get("/products")).json()).products).toEqual(DEFAULT_SEED);

    const cartId = (await (await api.post("/carts")).json()).id;
    expect((await api.put(`/carts/${cartId}/items/p-mouse`, { data: { quantity: 2 } })).status()).toBe(200);

    const key = randomUUID();
    const first = await api.post("/checkout", { headers: { "Idempotency-Key": key }, data: { cartId } });
    const retry = await api.post("/checkout", { headers: { "Idempotency-Key": key }, data: { cartId } });

    expect(first.status()).toBe(201);
    expect(retry.status()).toBe(201);
    expect(retry.headers()["idempotent-replayed"]).toBe("true");
    expect((await retry.json()).id).toBe((await first.json()).id);

    const stock = (await (await api.get("/products")).json()).products.find((p: { id: string }) => p.id === "p-mouse");
    expect(stock.stock).toBe(3);
    expect((await (await api.get("/orders")).json()).orders).toHaveLength(1);
  } finally {
    await api.dispose();
    proc.kill();
  }
});
