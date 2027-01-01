import react from "@vitejs/plugin-react";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

/** Writes sw.js with the list of files this build needs, so the app opens with no connection. */
const offline = (): Plugin => ({
  name: "offline",
  apply: "build",
  generateBundle(_, bundle) {
    const files = ["/", "/manifest.webmanifest", "/icon.svg", ...Object.keys(bundle).filter((file) => /\.(js|css|woff2)$/.test(file)).map((file) => `/${file}`)];
    const version = createHash("sha256").update(files.join()).update(readFileSync("index.html")).digest("hex").slice(0, 12);
    const source = readFileSync("src/sw.js", "utf8").replace("__VERSION__", version).replace('"__FILES__"', JSON.stringify(files));
    this.emitFile({ type: "asset", fileName: "sw.js", source });
  },
});

export default defineConfig({
  plugins: [react(), offline()],
  server: { host: "127.0.0.1" },
  test: { include: ["{src,shared,worker}/**/*.test.ts"] },
});
