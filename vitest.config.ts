// Tests run in Europe/Paris (the users' time zone) so local-day behaviour differs
// from UTC days. An explicit TZ (e.g. TZ=UTC npx vitest run) still wins. Set before
// anything else so the test workers start with it.
process.env.TZ = process.env.TZ || "Europe/Paris";

import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react-swc";
import path from "path";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.{test,spec}.{ts,tsx}"],
  },
  resolve: {
    alias: { "@": path.resolve(__dirname, "./src") },
  },
});
