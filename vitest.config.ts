import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

// Só para testes automáticos em desenvolvimento e no CI. Não faz parte do app em produção.
export default defineConfig({
  esbuild: { jsx: "automatic" },
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: { include: ["src/**/*.test.{ts,tsx}"], environment: "node", clearMocks: true },
});
