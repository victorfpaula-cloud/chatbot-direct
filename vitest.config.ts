import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

// Só para testes automáticos em desenvolvimento e no CI. Não faz parte do app em produção.
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: { include: ["src/**/*.test.ts"], environment: "node", clearMocks: true },
});
