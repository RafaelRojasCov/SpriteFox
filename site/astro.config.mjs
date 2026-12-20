import { defineConfig } from "astro/config";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  site: "https://spritefox.app",
  trailingSlash: "ignore",
  // three.js is its own lazily loaded chunk (the cover fox), so the size warning is expected.
  vite: { plugins: [tailwindcss()], build: { chunkSizeWarningLimit: 800 } },
});
