import type { AddressInfo } from "node:net";
import { createApp } from "./app.js";

// PORT=0 asks the OS for any free port (used by the smoke test).
const port = Number(process.env.PORT ?? 3000);

const server = createApp().listen(port, () => {
  const actual = (server.address() as AddressInfo).port;
  // The smoke test reads this exact line to find the port, so keep the format stable.
  console.log(`Commerce API listening on http://localhost:${actual}`);
});

// Stop accepting new connections and let in-flight requests finish before exiting.
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
