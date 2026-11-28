import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/specs",
  fullyParallel: true,        // safe because every test gets its own server
  forbidOnly: !!process.env.CI,
  retries: 0,                 // never hide flaky tests with retries in a reliability suite
  reporter: [
    ["list"],
    ["html", { outputFolder: "reports/html", open: "never" }],
    ["junit", { outputFile: "reports/junit.xml" }],
  ],
  use: {
    trace: "retain-on-failure", // full request/response trace for any failed test
  },
});
