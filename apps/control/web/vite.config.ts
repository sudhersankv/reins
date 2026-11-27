import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  build: {
    outDir: "dist",
    sourcemap: false,
  },
  server: {
    port: 5173,
    // Point `vite dev` at a real control service with:
    //   $env:VITE_API_ORIGIN="https://reins-control.fly.dev"; pnpm dev
    proxy:
      process.env.VITE_API_ORIGIN !== undefined && process.env.VITE_API_ORIGIN !== ""
        ? {
            "/api": { target: process.env.VITE_API_ORIGIN, changeOrigin: true },
          }
        : undefined,
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
  },
});
