import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [
    react(),
    {
      name: "release-local-frontend-port",
      configureServer({ config }) {
        if (process.platform !== "win32" || config.server.middlewareMode || config.server.port !== 5173) return;
        const script = fileURLToPath(new URL("../deploy/release-frontend-port.ps1", import.meta.url));
        execFileSync(
          "powershell.exe",
          ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script, "-ServerProcessId", String(process.pid)],
          { stdio: "inherit", windowsHide: true },
        );
      },
    },
  ],
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": process.env.PGUARD_DEV_GATEWAY || "http://127.0.0.1:8000",
      "/v1": process.env.PGUARD_DEV_GATEWAY || "http://127.0.0.1:8000",
    },
  },
  build: {
    outDir: "dist",
    sourcemap: false,
  },
});
