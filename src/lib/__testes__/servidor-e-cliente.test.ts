import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, normalize } from "node:path";
import { describe, expect, it } from "vitest";

// Componente de servidor que usa uma função ou um texto vindo de um arquivo "use client" quebra a
// tela só na hora de abrir: nem o TypeScript nem o build acusam. Este teste acusa.
const listar = (pasta: string): string[] =>
  readdirSync(pasta).flatMap((nome) => {
    const caminho = join(pasta, nome);
    return statSync(caminho).isDirectory() ? listar(caminho) : /\.tsx?$/.test(nome) && !/\.test\./.test(nome) ? [caminho] : [];
  });

const arquivos = new Map(listar("src").map((a) => [a, readFileSync(a, "utf8")]));
const ehDoCliente = (a: string) => /^\s*["']use client["']/.test(arquivos.get(a)!.replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, ""));

function resolver(de: string, alvo: string): string | undefined {
  const base = alvo.startsWith("@/") ? join("src", alvo.slice(2)) : alvo.startsWith(".") ? normalize(join(dirname(de), alvo)) : null;
  return base ? [".ts", ".tsx", "/index.ts", "/index.tsx"].map((fim) => base + fim).find((a) => arquivos.has(a)) : undefined;
}

function importacoes(arquivo: string) {
  const achadas = arquivos.get(arquivo)!.matchAll(/import\s+(type\s+)?[^"';]*?(?:\{([^}]*)\})?\s*from\s*["']([^"']+)["']/g);
  return Array.from(achadas, ([, soTipo, nomes, alvo]) => ({
    alvo: resolver(arquivo, alvo),
    nomes: soTipo ? [] : (nomes ?? "").split(",").map((n) => n.trim()).filter((n) => n && !n.startsWith("type ")),
  }));
}

describe("fronteira entre servidor e celular", () => {
  it("nada além de componente é importado de um arquivo \"use client\" por uma tela do servidor", () => {
    const pendentes = Array.from(arquivos.keys()).filter(
      (a) => /(^|\/)(page|layout|loading|not-found|route)\.tsx?$/.test(a) && !ehDoCliente(a)
    );
    const vistos = new Set<string>();
    const problemas: string[] = [];
    while (pendentes.length) {
      const atual = pendentes.pop()!;
      if (vistos.has(atual)) continue;
      vistos.add(atual);
      for (const { alvo, nomes } of importacoes(atual)) {
        if (!alvo) continue;
        if (!ehDoCliente(alvo)) pendentes.push(alvo);
        else problemas.push(...nomes.filter((n) => !/^[A-Z][a-z]/.test(n)).map((n) => `${atual} usa ${n} de ${alvo}`));
      }
    }
    expect(vistos.size).toBeGreaterThan(50);
    expect(problemas).toEqual([]);
  });
});
