import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// In development the API comes from a local agent, or from a deployed one with DESK_URL=https://… pnpm dev.
const desk = process.env.DESK_URL ?? "http://localhost:8787";
const proxy = { target: desk, changeOrigin: true, secure: true };

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  server: { port: 5173, proxy: { "/api": proxy, "/llms.txt": proxy, "/.well-known": proxy } },
});
