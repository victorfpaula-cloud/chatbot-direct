import { beforeEach, describe, expect, it, vi } from "vitest";
import { gerarHashDeSenha } from "@/lib/funcionarios";

const cookie = { valor: undefined as string | undefined };
vi.mock("next/headers", () => ({ cookies: () => ({ get: () => (cookie.valor ? { value: cookie.valor } : undefined) }) }));

import { contaComoFranquia, datasDoPeriodo, montarColunas, montarPainel, resumirPainel, somar, taxaDeResposta, type Franquia, type Numeros } from "@/lib/franquia";
import { entrarNaFranquia, franquiaDaSessao } from "@/lib/franquiaAcesso";
import { salvarUnidades } from "@/lib/franquiaEdicao";
import { config } from "@/middleware";

const num = (v: Partial<Numeros>): Numeros => ({ ...somar([]), ...v });

describe("números da franquia", () => {
  it("calcula os períodos e a comparação", () => {
    expect(datasDoPeriodo("7", "2027-01-02")).toEqual({ de: "2026-12-27", ate: "2027-01-02", antes: { de: "2026-12-20", ate: "2026-12-26" } });
    expect(datasDoPeriodo("3m", "2027-01-02").de).toBe("2026-11-01");
    expect(datasDoPeriodo("12m", "2027-01-02").de).toBe("2026-02-01");
  });
  it("marcação e foto não derrubam a taxa, que nunca passa de 100%", () => {
    expect(taxaDeResposta(num({ mensagens_det: 380, sem_texto: 194, respondidas_det: 179 }))).toBe(96);
    expect(taxaDeResposta(num({ mensagens_det: 5, sem_texto: 3, respondidas_det: 4 }))).toBe(100);
    expect(taxaDeResposta(num({}))).toBeNull();
  });
  it("não deixa buraco nos dias e agrupa por semana e por mês sem perder mensagem", () => {
    const dias = [{ dia: "2026-12-31", mensagens: 4, respondidas: 3, reservas: 1 }, { dia: "2027-01-02", mensagens: 2, respondidas: 2, reservas: 0 }];
    expect(montarColunas(dias, "2026-12-31", "2027-01-02", "7").map((c) => c.mensagens)).toEqual([4, 0, 2]);
    expect(montarColunas(dias, "2026-11-24", "2027-01-02", "12m").map((c) => [c.curto, c.mensagens])).toEqual([["nov/26", 0], ["dez/26", 4], ["jan/27", 2]]);
    const semanas = montarColunas(dias, "2026-11-24", "2027-01-02", "3m");
    expect(semanas.reduce((t, c) => t + c.mensagens, 0)).toBe(6);
    expect(semanas[0].rotulo).toBe("24/11 a 30/11");
  });

  const franquia: Franquia = { id: "f", nome: "Marca", unidades: ["a", "b"].map((id) => ({ id, nome: id, username: null, ativa: true, foto: null })) };
  function adminDePainel(primeiro_dia: string) {
    const pedidos: string[][] = [];
    const admin = {
      rpc: async (_: string, p: { p_contas: string[] }) => {
        pedidos.push(p.p_contas);
        return { data: { unidades: p.p_contas.map((c) => ({ account_id: c, ...num({ mensagens: 10, pessoas: 4, respondidas: 8 }) })), dias: [], assuntos: { precos: 3 }, horas: {}, primeiro_dia, primeiro_detalhe: primeiro_dia }, error: null };
      },
      from: () => ({ select: () => ({ in: async () => ({ data: [] }) }) }),
    };
    return { admin: admin as never, pedidos };
  }
  it("unidade de fora da franquia é ignorada: só consulta as contas dela", async () => {
    const { admin, pedidos } = adminDePainel("2026-01-01");
    await montarPainel(admin, franquia, "7", "conta-de-outro", "2027-01-02");
    await montarPainel(admin, franquia, "7", "b", "2027-01-02");
    expect(pedidos).toEqual([["a", "b"], ["a", "b"], ["b"], ["b"]]);
  });
  it("só compara quando o período anterior está completo", async () => {
    expect((await montarPainel(adminDePainel("2026-12-22").admin, franquia, "7", undefined, "2027-01-02")).antes).toBeNull();
    const p = await montarPainel(adminDePainel("2026-12-20").admin, franquia, "7", undefined, "2027-01-02");
    expect(p.antes?.mensagens).toBe(20);
    expect(resumirPainel(p)).toBe("Nos últimos 7 dias, 8 pessoas chamaram no Direct e o atendimento automático respondeu 16 mensagens. O assunto mais procurado foi preços e promoções.");
  });
});

describe("login do franqueador", () => {
  const senha_hash = gerarHashDeSenha("senha-certa");
  let acesso: { id: string; senha_hash: string; falhas: number; bloqueado_ate: string | null };
  let sessoes: { token_hash: string; expira_em: string }[];
  const admin = {
    from: (t: string) => ({
      select: () => ({
        ilike: (_: string, v: string) => ({ maybeSingle: async () => ({ data: v === "dono" ? acesso : null, error: null }) }),
        eq: (_: string, v: string) => ({ maybeSingle: async () => {
          const s = sessoes.find((x) => x.token_hash === v);
          return { data: s ? { ...s, chatbot_franquia_acessos: { franquia_id: "f1" } } : null, error: null };
        } }),
      }),
      insert: async (v: never) => { if (t === "chatbot_franquia_sessoes") sessoes.push(v); return { error: null }; },
      update: (v: object) => ({ eq: async () => { Object.assign(acesso, v); return { error: null }; } }),
    }),
  } as never;
  beforeEach(() => { acesso = { id: "1", senha_hash, falhas: 0, bloqueado_ate: null }; sessoes = []; cookie.valor = undefined; });

  it("entra, guarda só o hash do token e reconhece a sessão", async () => {
    const r = await entrarNaFranquia(admin, "dono", "senha-certa");
    if (!("token" in r)) throw new Error(r.erro);
    expect(sessoes[0].token_hash).not.toContain(r.token);
    cookie.valor = r.token;
    expect(await franquiaDaSessao(admin)).toBe("f1");
    sessoes[0].expira_em = "2020-01-01T00:00:00Z";
    expect(await franquiaDaSessao(admin)).toBeNull();
    cookie.valor = "inventado";
    expect(await franquiaDaSessao(admin)).toBeNull();
  });
  it("mesma mensagem para usuário ou senha errada, e trava na quinta", async () => {
    const semUsuario = await entrarNaFranquia(admin, "ninguem", "x");
    for (let i = 0; i < 5; i++) expect(await entrarNaFranquia(admin, "dono", "errada")).toEqual(semUsuario);
    expect(await entrarNaFranquia(admin, "dono", "senha-certa")).toEqual({ erro: expect.stringContaining("15 minutos") });
  });
});

it("nunca puxa a conta do shopping nem a de outra franquia", async () => {
  const gravadas: unknown[] = [];
  const apagadas: unknown[] = [];
  const dados: Record<string, unknown[]> = {
    chatbot_accounts: [{ id: "a" }, { id: "b" }, { id: "shopping", shoppinghub: true }, { id: "velha" }],
    chatbot_franquia_unidades: [{ account_id: "b", franquia_id: "outra" }, { account_id: "velha", franquia_id: "f" }],
  };
  const admin = { from: (t: string) => ({
    select: async () => ({ data: dados[t], error: null }),
    upsert: async (v: unknown[]) => { gravadas.push(...v); return { error: null }; },
    delete: () => ({ eq: () => ({ in: async (_: string, v: unknown[]) => { apagadas.push(...v); return { error: null }; } }) }),
  }) };
  await salvarUnidades(admin as never, "f", ["a", "b", "shopping"].map((conta) => ({ conta, apelido: "" })));
  expect(gravadas).toEqual([{ account_id: "a", franquia_id: "f", apelido: null }]);
  expect(apagadas).toEqual(["velha"]);
});

it("só a área da franquia sai do login do painel; contas e reservas seguem como estavam", () => {
  const protege = (caminho: string) => config.matcher.some((m) => new RegExp(`^${m}$`).test(caminho));
  for (const livre of ["/franquia", "/franquia/login", "/api/franquia/login", "/api/franquia/sair"]) expect(protege(livre)).toBe(false);
  for (const fechado of ["/contas", "/contas/franquias", "/contas/franquias/x/editar", "/api/contas/franquias", "/franquias"]) expect(protege(fechado)).toBe(true);
});

describe("painel de uma conta só", () => {
  const banco = (linha: unknown) => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: linha, error: null }) }) }) }) }) as any;
  it("a conta vira um grupo de uma unidade, com o mesmo id", async () => {
    const f = await contaComoFranquia(banco({ id: "a", page_name: "Casa Modelo", instagram_username: "casa", active: true, foto_perfil_url: null }), "a");
    expect(f).toEqual({ id: "a", nome: "Casa Modelo", unidades: [{ id: "a", nome: "Casa Modelo", username: "casa", ativa: true, foto: null }] });
  });
  it("conta que não existe devolve nada, sem erro", async () => {
    expect(await contaComoFranquia(banco(null), "x")).toBeNull();
  });
});
