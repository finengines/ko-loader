import { resolve } from "node:path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vitest/config"

export default defineConfig({
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  // Must match devUrl in src-tauri/tauri.conf.json.
  server: {
    // Only used when testing in a browser. See src/dev/bridge.ts.
    proxy: { "/ipc": "http://127.0.0.1:1421" },
    port: 1420,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**"] },
  },
  resolve: {
    alias: {
      "@": resolve(import.meta.dirname, "./src"),
    },
  },
  test: { include: ["src/**/*.test.ts"] },
})
