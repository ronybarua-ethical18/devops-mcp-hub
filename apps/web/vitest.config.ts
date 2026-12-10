// Vitest setup for the dashboard: tests live in test/ and import app code through the "@/" alias,
// the same way the app does, so a test exercises the file a screen really uses.
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } },
  test: { include: ["test/**/*.test.ts"] },
});
