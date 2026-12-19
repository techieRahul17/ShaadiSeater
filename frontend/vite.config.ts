/// <reference types="vitest/config" />
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // The seed data lives in ../data/seed and is shared with the backend.
    fs: { allow: [".."] },
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    css: false,
    // The page tests render the full 400-guest wedding. On a cold start or a busy
    // CI runner that can pass the 5 s default, so allow more before calling it a failure.
    testTimeout: 20_000,
  },
});
