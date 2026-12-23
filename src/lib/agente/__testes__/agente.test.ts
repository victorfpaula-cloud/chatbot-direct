import { describe, it, expect } from "vitest";
import { gerarChave, hashChave, extrairChave, REGEX_CHAVE } from "../chaves";
import { readFileSync } from "node:fs";
import { ACOES_DO_CARDAPIO, FERRAMENTAS, paraFormData, validarCampos } from "../ferramentas";

describe("chaves do agente", () => {
  it("gera chave no formato e hash estável", () => {
    const k = gerarChave();
    expect(REGEX_CHAVE.test(k.chave)).toBe(true);
    expect(k.hash).toBe(hashChave(k.chave));
    expect(k.prefixo).toBe(k.chave.slice(0, 7));
  });
  it("extrai de Bearer e x-api-key, rejeita lixo", () => {
    const k = gerarChave().chave;
    expect(extrairChave(new Request("http://x", { headers: { authorization: `Bearer ${k}` } }))).toBe(k);
    expect(extrairChave(new Request("http://x", { headers: { "x-api-key": k } }))).toBe(k);
    expect(extrairChave(new Request("http://x", { headers: { authorization: "Bearer abc" } }))).toBeNull();
  });
});

describe("ferramentas do agente", () => {
  it("nunca expõe exclusão de conta nem token", () => {
    const nomes = FERRAMENTAS.map((f) => f.name);
    expect(nomes.some((n) => /excluir_conta|apagar_conta|deletar_conta/.test(n))).toBe(false);
    expect(JSON.stringify(FERRAMENTAS.map((f) => f.description))).not.toMatch(/access_token/);
  });
  it("validarCampos aceita parcial e barra campo/tipo inválido", () => {
    expect(validarCampos({ tom_de_voz: "oi" }).ok).toBe(true);
    expect(validarCampos({ access_token: "x" }).ok).toBe(false);
    expect(validarCampos({ reserva_habilitada: "sim" }).ok).toBe(false);
    expect(validarCampos({}).ok).toBe(false);
  });
  it("nomes únicos e toda ação do cardápio existe de verdade", () => {
    const nomes = FERRAMENTAS.map((f) => f.name);
    expect(new Set(nomes).size).toBe(nomes.length);
    const casos = [...readFileSync("src/lib/cardapioAcoes.ts", "utf8").matchAll(/case "(\w+)"/g)].map((m) => m[1]);
    expect(Object.keys(ACOES_DO_CARDAPIO).sort()).toEqual(casos.sort());
  });
  it("converte dados em formulário e valida dias fechados", () => {
    const f = paraFormData({ disponivel: true, tags: ["vegano", "picante"], x: null });
    expect(f.get("disponivel")).toBe("1"); expect(f.getAll("tags")).toEqual(["vegano", "picante"]); expect(f.has("x")).toBe(false);
    expect(validarCampos({ reserva_dias_fechados: [0] }).ok).toBe(true);
    expect(validarCampos({ reserva_dias_fechados: [7] }).ok).toBe(false);
    expect(validarCampos({ reserva_dias_fechados: { a: 1 } }).ok).toBe(false);
  });
});

describe("consultas do agente", () => {
  /** Banco de mentira: qualquer encadeamento devolve a resposta da tabela. */
  const banco = (tabelas: Record<string, any>) => ({
    from: (t: string) => {
      const q: any = new Proxy({}, { get: (_x, k) => k === "then" ? (r: any) => Promise.resolve({ error: null, ...tabelas[t] }).then(r) : () => q });
      return q;
    },
  }) as any;
  const rodar = (nome: string, b: any, args: any) => FERRAMENTAS.find((f) => f.name === nome)!.executar(b, args) as Promise<any>;
  const config = { reserva_habilitada: true, reserva_modo: "periodo", reserva_limite_maximo: 40, reserva_limite_maximo_jantar: 60, reserva_dias_fechados: [], reserva_datas_bloqueadas: "25/12/2026" };

  it("ver_vagas calcula vagas e respeita data bloqueada", async () => {
    const b = banco({ chatbot_account_settings: { data: config }, chatbot_reservations: { data: [{ quantidade_pessoas: 10 }, { quantidade_pessoas: 5 }] } });
    const r = await rodar("ver_vagas", b, { account_id: "x", data: "2026-12-26" });
    expect(r.fechado).toBe(false);
    expect(r.lotacao.map((l: any) => [l.periodo, l.vagas])).toEqual([["almoco", 25], ["jantar", 45]]);
    expect((await rodar("ver_vagas", b, { account_id: "x", data: "2026-12-25" })).fechado).toBe(true);
    await expect(rodar("ver_vagas", b, { account_id: "x", data: "25/12" })).rejects.toThrow("AAAA-MM-DD");
  });
  it("resumo_geral soma as reservas de hoje", async () => {
    const b = banco({ chatbot_accounts: { data: [{ id: "x", page_name: "A" }] }, chatbot_account_settings: { data: config }, chatbot_atendimentos: { count: 3 }, chatbot_reservations: { data: [{ quantidade_pessoas: 4 }] } });
    const [r] = await rodar("resumo_geral", b, {});
    expect(r.reservas_hoje).toEqual({ quantidade: 1, pessoas: 4 }); expect(r.ultimas_24h.erros).toBe(3);
  });
  it("atualizar_configuracoes devolve os valores anteriores", async () => {
    const b = banco({ chatbot_account_settings: { data: { tom_de_voz: "antigo", guardrails: "g" } } });
    expect((await rodar("atualizar_configuracoes", b, { account_id: "x", campos: { tom_de_voz: "novo" } })).valores_anteriores).toEqual({ tom_de_voz: "antigo" });
  });
});
