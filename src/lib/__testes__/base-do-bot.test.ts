import { beforeEach, describe, expect, it, vi } from "vitest";

const gemini = vi.fn(async (..._a: any[]) => "Aceitamos sim!\n---\nQuer reservar?");
const geminiJson = vi.fn(async (..._a: any[]): Promise<any> => null);
vi.mock("@/lib/gemini", () => ({ gerarJsonComGemini: (...a: any[]) => geminiJson(...a), gerarRespostaComGemini: (...a: any[]) => gemini(...a), detectarReclamacao: vi.fn() }));
vi.mock("@/lib/metaMessaging", () => ({ enviarMensagemDirect: vi.fn(), enviarMensagemComBotoes: vi.fn(), buscarPerfilDoCliente: vi.fn(), mostrarDigitando: vi.fn() }));

import {
  agruparDuvidas, CAMPOS_DA_BASE, camposQueFaltam, fichaDoFormulario, juntarDuvida, limparFicha, juntarEdicao, montarTextoDaBase, naoSoubeResponder, TRECHOS_DE_NAO_SEI,
} from "@/lib/baseDoBot";
import { aplicarCadastro, cadastroDoLink } from "@/lib/cadastros";
import { aprovarRespostas, conferirRevisao, encaixarNaFicha, prepararPerguntas, receberRespostas, semDadosPessoais } from "@/lib/duvidasDoDono";
import { responderTeste } from "@/lib/respostaAutomatica";
import { foraDoHorarioComercial, resumirResultado } from "@/lib/relatorioSemanal";
import { validarCampos } from "@/lib/agente/ferramentas";
import { enviarMensagemDirect } from "@/lib/metaMessaging";

/** Banco falso: devolve o que a tabela tiver e anota o que foi gravado. */
function banco(tabelas: Record<string, any>) {
  const gravados: any[] = [];
  const from = (tabela: string) => {
    const q: any = {
      then: (ok: any) => Promise.resolve({ data: tabelas[tabela] ?? null, error: null }).then(ok),
    };
    for (const m of ["select", "eq", "in", "is", "or", "order", "limit", "not", "maybeSingle", "single"]) q[m] = () => q;
    for (const m of ["insert", "update", "upsert", "delete"]) q[m] = (v: any) => (gravados.push({ tabela, acao: m, v }), q);
    return q;
  };
  return { from, gravados } as any;
}

describe("Base em campos", () => {
  it("conta sem campos preenchidos manda exatamente o texto de antes", () => {
    const texto = "  Endereço: Rua A.\n\nHorário: 18h\n";
    expect(montarTextoDaBase({}, texto)).toBe(texto);
    expect(montarTextoDaBase(null, texto)).toBe(texto);
    expect(montarTextoDaBase(undefined, null)).toBe("");
  });
  it("campos entram com título, na ordem, e o texto livre fica por último", () => {
    const t = montarTextoDaBase({ pagamento: "Pix", contato: "3345-0000" }, "Desde 2005");
    expect(t).toBe("## Contato da casa (telefone e WhatsApp)\n3345-0000\n\n## Formas de pagamento\nPix\n\n## Outras informações\nDesde 2005");
  });
  it("resposta ensinada pode ser uma orientação, e o bot sabe disso", () => {
    const t = montarTextoDaBase({ duvidas: juntarDuvida("", "Forma de pagamento?", "Direcione para o caixa, envie o WhatsApp") }, "");
    expect(t).toContain("nunca copie a orientação para o cliente");
    expect(t).toContain("Resposta: Direcione para o caixa");
  });
  it("limpa campo desconhecido, vazio e quebra de linha do navegador", () => {
    expect(limparFicha({ contato: " a\r\nb ", precos: "  ", outro: "x", horario: 5 })).toEqual({ contato: "a\nb" });
    expect(limparFicha([1])).toEqual({});
    const f = new FormData();
    f.set("ficha_pagamento", "Pix");
    f.set("ficha_invasor", "x");
    expect(fichaDoFormulario(f)).toEqual({ pagamento: "Pix" });
  });
  it("avisa o essencial que falta e não tem campo repetido", () => {
    expect(camposQueFaltam({}).map((c) => c.chave)).toContain("pagamento");
    expect(camposQueFaltam(Object.fromEntries(CAMPOS_DA_BASE.map((c) => [c.chave, "x"])))).toEqual([]);
    expect(new Set(CAMPOS_DA_BASE.map((c) => c.chave)).size).toBe(CAMPOS_DA_BASE.length);
  });
  it("aba antiga salva depois não apaga o que entrou no meio", () => {
    const antes = { duvidas: "Pergunta: a\nResposta: b", pagamento: "Não sabemos.", contato: "1" };
    const banco = { duvidas: juntarDuvida(antes.duvidas, "Tem wifi?", "Tem."), pagamento: "Aceitamos Pix.", contato: "1" };
    // Só o contato foi mexido na aba: o resto fica como está no banco.
    expect(juntarEdicao({ ...antes, contato: "2" }, antes, banco)).toEqual({ ...banco, contato: "2" });
    // Mexeu nas dúvidas também: as duas mudanças ficam.
    expect(juntarEdicao({ ...antes, duvidas: "Pergunta: a\nResposta: B!" }, antes, banco).duvidas).toBe("Pergunta: a\nResposta: B!\n\nPergunta: Tem wifi?\nResposta: Tem.");
    // Apagou de propósito, sem nada novo no banco: continua apagado.
    expect(juntarEdicao({}, antes, antes)).toEqual({});
  });
  it("Muse só mexe em campo que existe", () => {
    expect(validarCampos({ base_ficha: { pagamento: "Pix", contato: "" } }).ok).toBe(true);
    expect(validarCampos({ base_ficha: { senha: "x" } }).ok).toBe(false);
    expect(validarCampos({ base_ficha: null }).ok).toBe(false);
  });
});

describe("Dúvidas que o bot não soube", () => {
  const linha = (id: string, pergunta: string | null, resposta = "Essa informação eu não tenho aqui.") => ({ id, mensagem_recebida: pergunta, resposta_enviada: resposta, criado_em: "2026-12-30T12:00:00Z" });
  it("reconhece quando ele não soube", () => {
    expect(naoSoubeResponder("Não tenho essa informação por aqui")).toBe(true);
    expect(naoSoubeResponder("Aceitamos Pix e cartão")).toBe(false);
    expect(TRECHOS_DE_NAO_SEI.every((t) => t === t.toLowerCase() && !t.includes('"'))).toBe(true);
  });
  it("junta repetidas e tira botão, link e número solto", () => {
    const r = agruparDuvidas([linha("1", "Aceita VR?"), linha("2", "aceita vr"), linha("3", "[botão] Sim"), linha("4", "https://exemplo.com/abc"), linha("5", "123"), linha("6", null), linha("7", "Tem wifi?", "Tem sim!")]);
    expect(r).toHaveLength(1);
    expect(r[0].ids).toEqual(["1", "2"]);
  });
});

describe("Quem perguntou", () => {
  it("mostra cada cliente uma vez, com o @ quando tem", () => {
    const l = (id: string, cliente_nome: string | null, cliente_username: string | null) => ({ id, mensagem_recebida: "Aceita VR?", resposta_enviada: "não sei te dizer", criado_em: "x", cliente_nome, cliente_username });
    const [d] = agruparDuvidas([l("1", "Ana", "ana.teste"), l("2", "Ana", "@ana.teste"), l("3", "Bia", null), l("4", null, null)]);
    expect(d.clientes).toEqual([{ nome: "Ana", username: "ana.teste" }, { nome: "Bia", username: null }]);
  });
});

describe("Conversa de teste", () => {
  beforeEach(() => gemini.mockClear());
  const config = { reserva_habilitada: true, palavra_chave_reserva: "reserva", base_ficha: { pagamento: "Pix e VR" }, base_conhecimento: "Desde 2005", tom_de_voz: "Leve", guardrails: "" };

  it("usa a base da conta, divide a resposta e não envia nem grava nada", async () => {
    const b = banco({ chatbot_account_settings: config, chatbot_keywords: [] });
    const r = await responderTeste(b, { contaId: "c" }, [], "Aceita VR?");
    expect(r).toEqual({ tipo: "gemini", mensagens: ["Aceitamos sim!", "Quer reservar?"] });
    expect(gemini.mock.calls[0][0]).toContain("## Formas de pagamento\nPix e VR");
    expect(gemini.mock.calls[0][0]).toContain("Desde 2005");
    expect(b.gravados).toEqual([]);
    expect(enviarMensagemDirect).not.toHaveBeenCalled();
  });
  it("reserva e palavra-chave vêm antes, como no Direct", async () => {
    const b = banco({ chatbot_account_settings: config, chatbot_keywords: [{ palavra_chave: "cardápio, menu", mensagens: ["Aqui está"] }] });
    expect((await responderTeste(b, { contaId: "c" }, [], "quero fazer uma reserva"))?.tipo).toBe("reserva");
    expect(await responderTeste(b, { contaId: "c" }, [], "me manda o CARDAPIO")).toEqual({ tipo: "palavra_chave", mensagens: ["Aqui está"] });
    expect(gemini).not.toHaveBeenCalled();
  });
  it("cliente novo, sem conta, já conversa com o jeito padrão", async () => {
    const r = await responderTeste(banco({}), { ficha: { contato: "WhatsApp 90000-0000" } }, [], "oi");
    expect(r?.tipo).toBe("gemini");
    expect(gemini.mock.calls[0][0]).toContain("WhatsApp 90000-0000");
    expect(gemini.mock.calls[0][0]).toContain("Não invente produtos");
  });
});

describe("Cadastro de cliente novo", () => {
  const cadastro = { id: "k", token: "a".repeat(32), nome: "X", account_id: null, ficha: { contato: "novo" }, criado_em: "", expira_em: "2099-01-01T00:00:00Z", enviado_em: null, aplicado_em: null };
  it("link errado, vencido ou já usado não abre", async () => {
    expect(await cadastroDoLink(banco({ chatbot_cadastros: cadastro }), cadastro.token)).toBeTruthy();
    expect(await cadastroDoLink(banco({ chatbot_cadastros: cadastro }), "curto")).toBeNull();
    expect(await cadastroDoLink(banco({ chatbot_cadastros: { ...cadastro, expira_em: "2026-01-01T00:00:00Z" } }), cadastro.token)).toBeNull();
    expect(await cadastroDoLink(banco({ chatbot_cadastros: { ...cadastro, aplicado_em: "2026-12-30" } }), cadastro.token)).toBeNull();
  });
  it("passa para a conta sem apagar campo vazio nem trocar o jeito que já existe", async () => {
    const b = banco({ chatbot_accounts: { id: "c", shoppinghub: false }, chatbot_account_settings: { base_ficha: { contato: "velho", horario: "18h" }, tom_de_voz: "da casa", guardrails: "" } });
    await aplicarCadastro(b, cadastro, "c");
    const { v } = b.gravados.find((g: any) => g.tabela === "chatbot_account_settings");
    expect(v.base_ficha).toEqual({ contato: "novo", horario: "18h" });
    expect(v).not.toHaveProperty("tom_de_voz");
  });
  it("conta nova nasce com tom e regras; shopping fica de fora", async () => {
    const b = banco({ chatbot_accounts: { id: "c", shoppinghub: false } });
    await aplicarCadastro(b, cadastro, "c");
    expect(b.gravados[0].v.guardrails).toContain("Não invente");
    const s = banco({ chatbot_accounts: { id: "c", shoppinghub: true } });
    await expect(aplicarCadastro(s, cadastro, "c")).rejects.toThrow("shopping");
    expect(s.gravados).toEqual([]);
  });
});

describe("Relatório que mostra o resultado", () => {
  it("fora do horário: noite, cedo e fim de semana", () => {
    expect(foraDoHorarioComercial("2026-12-29T15:00:00-03:00")).toBe(false);
    expect(foraDoHorarioComercial("2026-12-29T09:00:00-03:00")).toBe(false);
    expect(foraDoHorarioComercial("2026-12-29T18:00:00-03:00")).toBe(true);
    expect(foraDoHorarioComercial("2026-12-29T00:30:00-03:00")).toBe(true);
    expect(foraDoHorarioComercial("2026-12-26T12:00:00-03:00")).toBe(true);
  });
  it("frase com singular, plural e sem reserva", () => {
    const r: any = { totalDias: 7, totalAtendimentos: 1, totalRespondidas: 4, respondidasForaDoHorario: 1, reservaHabilitada: true, totalReservas: 1, totalPessoasReservas: 6 };
    expect(resumirResultado(r)).toBe("Nos últimos 7 dias, o atendimento automático conversou com 1 pessoa e respondeu 4 mensagens. De cada 100 mensagens respondidas, 25 chegaram à noite, cedo ou no fim de semana. Entrou 1 reserva, para 6 pessoas.");
    expect(resumirResultado({ ...r, reservaHabilitada: false, respondidasForaDoHorario: 0 })).not.toContain("reserva,");
  });
});

describe("Dúvidas que o dono responde", () => {
  beforeEach(() => geminiJson.mockReset());
  const VELHO = "Não temos essa informação aqui.";
  const ficha = { pagamento: `Pix.\n${VELHO}` };

  it("revisão não pode inventar, trocar nem perder número ou link", () => {
    const r = (texto: string, resposta: string) => conferirRevisao({ campo: "precos", texto }, "Quanto é o rodízio?", resposta, {});
    expect(r("O rodízio custa R$ 99.", "é 99 reais")).toEqual({ campo: "precos", texto: "O rodízio custa R$ 99.", sai: null, alerta: null });
    expect(r("O rodízio custa R$ 89.", "é 99 reais").texto).toBe("é 99 reais");
    expect(r("Consulte o valor.", "é 99 reais").alerta).toContain("número");
    expect(r("Veja em https://outro.com", "ve no site").alerta).toBeTruthy();
    expect(conferirRevisao(undefined, "p", "sim", {})).toMatchObject({ campo: "duvidas", texto: "sim" });
    expect(conferirRevisao({ campo: "senha", texto: "Sim." }, "p", "sim", {}).campo).toBe("duvidas");
  });
  it("só tira da base trecho que existe mesmo no campo", () => {
    expect(conferirRevisao({ campo: "pagamento", texto: "Aceitamos VR.", sai: VELHO }, "VR?", "sim", ficha).sai).toBe(VELHO);
    expect(conferirRevisao({ campo: "pagamento", texto: "Aceitamos VR.", sai: "outra coisa" }, "VR?", "sim", ficha).sai).toBeNull();
    expect(encaixarNaFicha(ficha, "VR?", { campo: "pagamento", texto: "Aceitamos VR.", sai: VELHO })).toEqual({ pagamento: "Pix.\nAceitamos VR." });
    expect(encaixarNaFicha(ficha, "Tem wifi?", { campo: "duvidas", texto: "Tem.", sai: null }).duvidas).toBe("Pergunta: Tem wifi?\nResposta: Tem.");
  });
  it("tira telefone, e-mail e @ da pergunta", () => {
    expect(semDadosPessoais("Sou @fulano.x (17) 99999-0000 a@b.com e quero saber: abre dia 31/12/2026?")).toBe("Sou e quero saber: abre dia 31/12/2026?");
  });
  it("prepara as perguntas juntando as repetidas, e ignora número que não existe", async () => {
    const at = (id: string, m: string) => ({ id, mensagem_recebida: m, resposta_enviada: "não sei te dizer", criado_em: "2026-12-30T10:00:00Z", cliente_nome: "cliente_segredo", cliente_username: "cliente_segredo" });
    const b = banco({ chatbot_accounts: { shoppinghub: false }, chatbot_atendimentos: [at("1", "aceita vr"), at("2", "passa vale refeição?"), at("3", "fofoca boa")] });
    geminiJson.mockResolvedValue([{ pergunta: "Vocês aceitam vale-refeição?", numeros: [1, 2, 99] }, { pergunta: "Repetida", numeros: [2] }]);
    expect(await prepararPerguntas(b, "c")).toBe(1);
    expect(JSON.stringify(geminiJson.mock.calls[0])).not.toContain("cliente_segredo");
    expect(b.gravados[0].v).toEqual([{ account_id: "c", pergunta: "Vocês aceitam vale-refeição?", atendimento_ids: ["1", "2"] }]);
    geminiJson.mockResolvedValue(null);
    await expect(prepararPerguntas(b, "c")).rejects.toThrow("Tente de novo");
    await expect(prepararPerguntas(banco({ chatbot_accounts: { shoppinghub: true } }), "c")).rejects.toThrow("não usa a base");
  });
  it("resposta do dono fica salva mesmo se a revisão falhar", async () => {
    const b = banco({ chatbot_duvidas_dono: [{ id: "p1", pergunta: "VR?", atendimento_ids: ["1"], resposta: null, revisao: null }] });
    expect(await receberRespostas(b, "c", { p1: " sim ", intruso: "x" })).toBe(1);
    expect(b.gravados).toHaveLength(1);
    expect(b.gravados[0].v).toMatchObject({ resposta: "sim", revisao: null });
    expect(await receberRespostas(b, "c", { p1: "  " })).toBe(0);
  });
  it("aprovar escreve no campo certo e tira a dúvida da lista", async () => {
    const b = banco({
      chatbot_duvidas_dono: [{ id: "p1", pergunta: "VR?", atendimento_ids: ["1"], resposta: "sim", revisao: { campo: "pagamento", texto: "x", sai: VELHO, alerta: null } }],
      chatbot_account_settings: { base_ficha: ficha },
      chatbot_atendimentos: [{ id: "1" }],
    });
    expect(await aprovarRespostas(b, "c", [{ id: "p1", campo: "pagamento", texto: "Aceitamos VR.", tirar: true }])).toBe(1);
    expect(b.gravados.find((g: any) => g.tabela === "chatbot_account_settings").v.base_ficha).toEqual({ pagamento: "Pix.\nAceitamos VR." });
    expect(b.gravados.find((g: any) => g.tabela === "chatbot_perguntas_resolvidas").v).toEqual([{ atendimento_id: "1", account_id: "c" }]);
    await expect(aprovarRespostas(b, "c", [])).rejects.toThrow("Marque");
  });
});
