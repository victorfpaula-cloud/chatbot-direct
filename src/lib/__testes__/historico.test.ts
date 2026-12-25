import { afterEach, describe, expect, it, vi } from "vitest";

const midsGravados = vi.fn(async (_linha: any) => ({ error: null }));
vi.mock("@/lib/supabase/admin", () => ({ criarClienteAdmin: () => ({ from: () => ({ insert: midsGravados }) }) }));

import { buscarTudo } from "../buscarTudo";
import { enviarMensagemComBotoes, enviarMensagemDirect } from "../metaMessaging";
import { montarRelatorio } from "../relatorioSemanal";
import { anotandoRespostas } from "../respostasEnviadas";

afterEach(() => vi.unstubAllGlobals());

/** Igual ao banco: nunca devolve mais de 1.000 linhas, e não avisa. */
const cortar = (linhas: any[], de: number, ate: number) => linhas.slice(de, Math.min(ate + 1, de + 1000));

describe("nada fica de fora por causa do limite de 1.000 linhas", () => {
  it("busca em blocos até acabar, inclusive quando fecha certinho em mil", async () => {
    for (const total of [0, 3, 1000, 2150]) {
      const linhas = Array.from({ length: total }, (_, i) => i);
      const bloco = vi.fn(async (de: number, ate: number) => ({ data: cortar(linhas, de, ate), error: null }));
      expect(await buscarTudo(bloco)).toEqual(linhas);
      expect(bloco).toHaveBeenCalledTimes(Math.floor(total / 1000) + 1);
    }
  });
  it("falha no meio vira erro, nunca número pela metade", async () => {
    const bloco = async (de: number) => (de === 0 ? { data: Array(1000).fill(1), error: null } : { data: null, error: { message: "caiu" } });
    await expect(buscarTudo(bloco)).rejects.toThrow("caiu");
  });
  it("o relatório soma todas as mensagens do período", async () => {
    const linhas = Array.from({ length: 1500 }, (_, i) => ({ instagram_scoped_id: `p${i % 300}`, cliente_nome: null, cliente_username: null, criado_em: "2026-12-10T15:00:00Z", mensagem_recebida_em: null, status: "respondido" }));
    const admin: any = { from: (tabela: string) => {
      const q: any = { select: () => q, eq: () => q, gte: () => q, lt: () => q, order: () => q };
      q.maybeSingle = async () => ({ data: {}, error: null });
      q.range = async (de: number, ate: number) => ({ data: tabela === "chatbot_atendimentos" ? cortar(linhas, de, ate) : [], error: null });
      return q;
    } };
    const r = await montarRelatorio(admin, "c1", { inicioISO: "2026-12-01", fimISO: "2026-12-24" });
    expect([r.totalMensagens, r.totalAtendimentos]).toEqual([1500, 300]);
  });
});

describe("guarda o que o bot mandou de verdade", () => {
  const meta = (status = 200) => vi.stubGlobal("fetch", vi.fn(async () => Response.json(status === 200 ? { message_id: "m" } : { error: {} }, { status })));

  it("texto e botões, na ordem; o que a Meta recusou não entra", async () => {
    const respostas: string[] = [];
    await anotandoRespostas(respostas, async () => {
      meta();
      await enviarMensagemDirect("t", "cli", "Oi! Vamos reservar.");
      await enviarMensagemComBotoes("t", "cli", "Pra qual dia?", [{ titulo: "Hoje", payload: "H" }, { titulo: "Amanhã", payload: "A" }]);
      meta(400);
      await expect(enviarMensagemDirect("t", "cli", "não saiu")).rejects.toThrow();
    });
    expect(respostas).toEqual(["Oi! Vamos reservar.", "Pra qual dia?\n[Hoje] [Amanhã]"]);
  });
  it("duas conversas ao mesmo tempo não se misturam, e fora de uma conversa nada quebra", async () => {
    meta();
    const ana: string[] = [], bia: string[] = [];
    await Promise.all([
      anotandoRespostas(ana, async () => { await enviarMensagemDirect("t", "a", "ana 1"); await enviarMensagemDirect("t", "a", "ana 2"); }),
      anotandoRespostas(bia, async () => { await enviarMensagemDirect("t", "b", "bia 1"); }),
    ]);
    expect([ana, bia]).toEqual([["ana 1", "ana 2"], ["bia 1"]]);
    await expect(enviarMensagemDirect("t", "c", "solta")).resolves.not.toThrow();
  });
});
