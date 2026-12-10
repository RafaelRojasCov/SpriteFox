import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // `target/` son decenas de miles de archivos: vigilarlos llega a colgar el servidor.
  server: { port: 5174, strictPort: true, watch: { ignored: ["**/target/**", "**/.claude/worktrees/**"] } },
});
