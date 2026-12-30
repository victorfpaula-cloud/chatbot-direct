import { beforeEach, describe, expect, it, vi } from "vitest";

// Conversas inteiras com banco em memória: só a Meta, o Gemini e os avisos são de mentira.
const enviadas: string[] = [];
let banco: Record<string, any[]>;
let gemini: (corpo: any) => string | null;
let clienteFalso: any;
let autor: any;

vi.mock("@/lib/reservasAutor", () => ({ resolverAutorDaAcao: async () => autor }));
vi.mock("@/lib/supabase/admin", () => ({ criarClienteAdmin: () => clienteFalso }));
vi.mock("@/lib/metaMessaging", async () => {
  const { anotarResposta } = await import("@/lib/respostasEnviadas");
  const registrar = (cliente: string, texto: string) => {
    enviadas.push(texto);
    anotarResposta(texto);
    banco.chatbot_direct_mids_enviados.push({ mid: `b${enviadas.length}`, cliente_id: cliente, enviado_em: new Date().toISOString() });
  };
  return {
    enviarMensagemDirect: vi.fn(async (_t: string, c: string, texto: string) => registrar(c, texto)),
    enviarMensagemComBotoes: vi.fn(async (_t: string, c: string, texto: string, b: any[]) => registrar(c, `${texto} [${b.map((x) => x.titulo).join("|")}]`)),
    buscarPerfilDoCliente: vi.fn(async () => ({ nome: "Ana Souza", username: "ana" })),
    mostrarDigitando: vi.fn(async () => {}),
  };
});
vi.mock("@/lib/notificacoesAdmin", () => ({ notificarNovaReserva: vi.fn(), notificarLotacaoAtingida: vi.fn(), notificarLotacaoParcial: vi.fn() }));
const pushDaEspera = vi.fn();
const pushDeCancelada = vi.fn();
vi.mock("@/lib/webPush", () => ({
  notificarVagaNaListaDeEspera: (...a: any[]) => pushDaEspera(...a),
  notificarReservaCancelada: async (...a: any[]) => pushDeCancelada(...a),
}));
vi.mock("@/lib/email", () => ({ enviarEmailDeReclamacao: vi.fn() }));
vi.mock("@/lib/googleSheets", () => ({ adicionarLinhaNaPlanilha: vi.fn(async () => true) }));

import { NextRequest } from "next/server";
import { POST as rotaDeIncluir } from "@/app/api/reservas/nova/route";
import { notificarNovaReserva } from "@/lib/notificacoesAdmin";
import { oQueFaltaNaReserva } from "@/lib/novaReserva";
import { adicionarLinhaNaPlanilha } from "@/lib/googleSheets";
import { agruparMensagensRapidas } from "@/lib/debounce";
import { cabeNoLimite, prepararConfirmacaoDeReserva } from "@/lib/reservas";
import { pedeCancelamento, respondeCancelamento } from "@/lib/entenderReserva";
import { processarEventoDeMensagem, reprocessarEventosPendentes } from "@/lib/processarDirect";
import { avisarListaDeEspera, lembrarReservasParadas } from "@/lib/tarefasDeReserva";
import { identificarAnexo, interpretarLeitura, urlDeMidiaConfiavel } from "@/lib/midia";
import { interpretarRespostaDaEspera } from "@/lib/listaDeEspera";

const PADROES: Record<string, () => any> = {
  chatbot_eventos_direct: () => ({ tentativas: 1, texto_extraido: null, ultimo_erro: null, criado_em: new Date().toISOString(), atualizado_em: new Date().toISOString() }),
  chatbot_atendimentos: () => ({ criado_em: new Date().toISOString() }),
  chatbot_mensagens_pendentes: () => ({ criado_em: new Date().toISOString() }),
  chatbot_lista_espera: () => ({ criado_em: new Date().toISOString() }),
  chatbot_lembretes_reserva: () => ({ enviado_em: new Date().toISOString() }),
  chatbot_conversations: () => ({ humano_respondeu_em: null }),
};
let seq = 0;

function criarBanco() {
  const consulta = (tabela: string) => {
    const filtros: ((l: any) => boolean)[] = [];
    let acao: "select" | "insert" | "update" | "delete" = "select";
    let valor: any, uma = false, max = Infinity, porCima = false;
    const compara = (f: (a: any, b: any) => boolean) => (c: string, v: any) => { filtros.push((l) => l[c] != null && f(l[c], v)); return q; };
    const executar = () => {
      const linhas = (banco[tabela] ??= []);
      let r: any[];
      if (acao === "insert") {
        r = [valor].flat().map((v) => ({ id: `id${++seq}`, ...PADROES[tabela]?.(), ...structuredClone(v) }));
        if (tabela === "chatbot_processed_messages" && linhas.some((l) => l.message_id === r[0].message_id)) return { data: null, error: { code: "23505" } };
        const igual = tabela === "chatbot_conversations" && linhas.find((l) => l.instagram_scoped_id === r[0].instagram_scoped_id);
        if (igual && !porCima) return { data: null, error: { code: "23505" } };
        if (igual) r = [Object.assign(igual, structuredClone(valor))];
        else linhas.push(...r);
      } else {
        r = linhas.filter((l) => filtros.every((f) => f(l))).slice(0, max);
        if (acao === "update") r.forEach((l) => Object.assign(l, structuredClone(valor)));
        if (acao === "delete") banco[tabela] = linhas.filter((l) => !r.includes(l));
      }
      r = structuredClone(r);
      return { data: uma ? r[0] ?? null : r, error: null };
    };
    const q: any = {
      select: () => q, order: () => q,
      insert: (v: any) => ((acao = "insert"), (valor = v), q),
      update: (v: any) => ((acao = "update"), (valor = v), q),
      upsert: (v: any) => ((acao = "insert"), (valor = v), (porCima = true), q),
      delete: () => ((acao = "delete"), q),
      eq: compara((a, b) => a === b), neq: compara((a, b) => a !== b),
      gt: compara((a, b) => a > b), gte: compara((a, b) => a >= b), lt: compara((a, b) => a < b), lte: compara((a, b) => a <= b),
      in: (c: string, v: any[]) => (filtros.push((l) => v.includes(l[c])), q),
      is: (c: string) => (filtros.push((l) => l[c] == null), q),
      not: (c: string, op: string, v: any) => (filtros.push((l) => op === "is" ? l[c] != null : !new RegExp(String(v).replace(/%/g, ".*"), "i").test(l[c] ?? "")), q),
      limit: (n: number) => ((max = n), q),
      single: () => ((uma = true), q), maybeSingle: () => ((uma = true), q),
      then: (ok: any, falha: any) => Promise.resolve().then(executar).then(ok, falha),
    };
    return q;
  };
  return {
    from: consulta,
    rpc: (nome: string, p: any) => {
      let data: any = null;
      if (nome === "chatbot_marcar_assinatura_processada") {
        const c = banco.chatbot_conversations.find((l) => l.id === p.p_conversa_id);
        const repetida = c?.ultima_assinatura_processada === p.p_assinatura && Date.now() - c.ultima_assinatura_em < p.p_janela_segundos * 1000;
        if (c && !repetida) Object.assign(c, { ultima_assinatura_processada: p.p_assinatura, ultima_assinatura_em: Date.now() });
        data = Boolean(c) && !repetida;
      }
      if (nome === "chatbot_confirmar_reserva") {
        const ja = banco.chatbot_reservations.filter((r) => r.data_reserva === p.p_data && (p.p_dia_inteiro || r.periodo === p.p_periodo)).reduce((n, r) => n + r.quantidade_pessoas, 0);
        const repetida = banco.chatbot_reservations.find((r) => r.instagram_scoped_id === p.p_scoped_id && r.data_reserva === p.p_data && r.periodo === p.p_periodo && r.quantidade_pessoas === p.p_pessoas);
        if (repetida) data = { situacao: "repetida", reserva_id: repetida.id, ja_reservado: 0 };
        else if (p.p_limite != null && !cabeNoLimite(ja, p.p_pessoas, p.p_limite)) data = { situacao: "lotado", reserva_id: null, ja_reservado: ja };
        else {
          const id = `r${++seq}`;
          banco.chatbot_reservations.push({ id, account_id: p.p_account_id, data_reserva: p.p_data, periodo: p.p_periodo, quantidade_pessoas: p.p_pessoas, instagram_scoped_id: p.p_scoped_id, cliente_nome: p.p_nome, whatsapp: p.p_whatsapp, confirmado_em: new Date().toISOString() });
          data = { situacao: "ok", reserva_id: id, ja_reservado: ja };
        }
      }
      if (nome === "chatbot_alterar_pessoas_da_reserva") {
        const reserva = banco.chatbot_reservations.find((r) => r.id === p.p_reserva_id);
        data = { situacao: "ok", anterior: reserva.quantidade_pessoas };
        reserva.quantidade_pessoas = p.p_pessoas;
      }
      const r: any = Promise.resolve({ data, error: null });
      r.maybeSingle = () => Promise.resolve({ data, error: null });
      return r;
    },
  };
}

let n = 0;
const evento = (message: any, extra: any = {}) => ({ sender: { id: "cli" }, recipient: { id: "ig" }, timestamp: Date.now(), message: { mid: `m${++n}`, ...message }, ...extra });
const toque = (payload: string, title: string) => ({ sender: { id: "cli" }, recipient: { id: "ig" }, timestamp: Date.now(), postback: { mid: `m${++n}`, payload, title } });
const URL_DA_META = "https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=1";
const audio = () => evento({ attachments: [{ type: "audio", payload: { url: URL_DA_META } }] });
const foto = () => evento({ attachments: [{ type: "image", payload: { url: URL_DA_META } }] });
const mencao = () => evento({ attachments: [{ type: "story_mention", payload: { url: URL_DA_META } }] });
/** Adianta o relógio enquanto roda: a espera de 2,5s que junta mensagens seguidas passa na hora. */
const correndo = async <T>(tarefa: Promise<T>): Promise<T> => {
  let fim = false;
  const marcar = () => void (fim = true);
  tarefa.then(marcar, marcar);
  while (!fim) await vi.advanceTimersByTimeAsync(250);
  return tarefa;
};
const mandar = (e: any) => correndo(processarEventoDeMensagem(clienteFalso, e));
const envelhecer = (tabela: string, campo: string, minutos: number) =>
  banco[tabela].forEach((l) => (l[campo] = new Date(new Date(l[campo]).getTime() - minutos * 60_000).toISOString()));
const DATA = "2099-01-10";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout"], shouldAdvanceTime: true, advanceTimeDelta: 400 });
  vi.setSystemTime(new Date("2026-12-23T15:00:00Z")); // 12h em São Paulo
  enviadas.length = 0;
  pushDaEspera.mockClear();
  pushDeCancelada.mockClear();
  process.env.GEMINI_API_KEY = "x";
  banco = {
    chatbot_accounts: [{ id: "c1", access_token: "t", instagram_user_id: "ig", active: true, shoppinghub: false, page_name: "Casa" }],
    chatbot_account_settings: [{
      account_id: "c1", base_conhecimento: "Bolo de morango R$ 20", chatbot_direct_habilitado: true, midia_direct_habilitada: true,
      reserva_habilitada: true, palavra_chave_reserva: "reserva", reserva_modo: "periodo", reserva_limite_maximo: 30, reserva_limite_maximo_jantar: 10,
      reserva_recuperacao_habilitada: true, reserva_lista_espera_habilitada: true,
    }],
    chatbot_keywords: [{ account_id: "c1", ativo: true, palavra_chave: "cardápio", mensagens: ["LINK DO CARDÁPIO"], pausa_entre_mensagens_ms: 0 }],
    chatbot_direct_mids_enviados: [], chatbot_reservations: [], chatbot_atendimentos: [], chatbot_lista_espera: [],
    chatbot_eventos_direct: [], chatbot_conversations: [], chatbot_lembretes_reserva: [], chatbot_direct_pausas: [],
  };
  clienteFalso = criarBanco();
  gemini = () => "resposta do gemini";
  vi.stubGlobal("fetch", vi.fn(async (url: string, opcoes?: any) => {
    if (String(url).startsWith(URL_DA_META)) return new Response(Buffer.from("abc"), { headers: { "content-type": "video/mp4" } });
    const corpo = JSON.parse(opcoes.body);
    if (/classifica mensagens/.test(corpo.system_instruction.parts[0].text)) return Response.json({ candidates: [{ content: { parts: [{ text: "NAO" }] } }] });
    const texto = gemini(corpo);
    if (texto === null) return new Response("fora do ar", { status: 400 });
    return Response.json({ candidates: [{ content: { parts: [{ text: texto }] } }] });
  }));
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const ehLeitura = (corpo: any) => Boolean(corpo.contents.at(-1).parts[0].inline_data);
const ultimo = () => banco.chatbot_atendimentos.at(-1);

describe("áudio, foto e story", () => {
  it("áudio pedindo reserva abre a reserva e fica escrito no histórico", async () => {
    gemini = (c) => (ehLeitura(c) ? "Oi, quero fazer uma reserva" : "não devia chegar aqui");
    await mandar(audio());
    expect(enviadas[0]).toMatch(/Pra qual dia/);
    expect(ultimo()).toMatchObject({ mensagem_recebida: "[áudio] Oi, quero fazer uma reserva", tipo_resposta: "reserva", status: "respondido" });
    expect(banco.chatbot_eventos_direct).toHaveLength(0);
  });
  it("áudio responde a etapa atual da reserva", async () => {
    banco.chatbot_conversations.push({ id: "v", account_id: "c1", instagram_scoped_id: "cli", fluxo_atual: "reserva", etapa_atual: "pessoas", dados_coletados: { data_reserva: DATA, periodo: "jantar" }, atualizado_em: new Date().toISOString() });
    gemini = () => "4 pessoas";
    await mandar(audio());
    expect(banco.chatbot_conversations[0]).toMatchObject({ etapa_atual: "whatsapp", dados_coletados: { quantidade_pessoas: 4 } });
  });
  it("foto vai pro Gemini com a regra do comprovante e nunca dispara palavra-chave nem reserva", async () => {
    let regras = "";
    gemini = (c) => (ehLeitura(c) ? "Foto do cardápio com uma reserva anotada" : ((regras = c.system_instruction.parts[0].text), "Que linda foto!"));
    await mandar(foto());
    expect(enviadas).toEqual(["Que linda foto!"]);
    expect(regras).toMatch(/NUNCA confirme pagamento/);
    expect(banco.chatbot_conversations).toHaveLength(0);
  });
  it("figurinha e foto sem pergunta ficam em silêncio; vídeo também", async () => {
    gemini = () => "IGNORAR";
    await mandar(foto());
    await mandar(evento({ attachments: [{ type: "video", payload: { url: URL_DA_META } }] }));
    expect(enviadas).toEqual([]);
  });
  it("agradece a marcação uma vez por dia", async () => {
    await mandar(mencao()); await mandar(mencao());
    expect(enviadas).toHaveLength(1);
    vi.setSystemTime(new Date("2026-12-24T16:00:00Z"));
    await mandar(mencao());
    expect(enviadas).toHaveLength(2);
  });
  it("respeita equipe na conversa e a chavinha desligada", async () => {
    banco.chatbot_direct_pausas.push({ account_id: "c1", cliente_instagram_scoped_id: "cli", pausado_em: new Date().toISOString() });
    gemini = () => "ILEGIVEL";
    await mandar(audio()); await mandar(mencao());
    banco.chatbot_direct_pausas = [];
    banco.chatbot_account_settings[0].midia_direct_habilitada = false;
    await mandar(audio()); await mandar(mencao());
    expect(enviadas).toEqual([]);
  });
  it("identifica anexos e só aceita endereço da Meta", () => {
    expect(urlDeMidiaConfiavel("https://fbsbx.com.mal.com/x")).toBe(false);
    expect(urlDeMidiaConfiavel("http://lookaside.fbsbx.com/x")).toBe(false);
    expect(identificarAnexo({ attachments: [{ type: "ig_reel", payload: { url: URL_DA_META } }] })).toBeNull();
    expect(interpretarLeitura(" Ilegível. ")).toEqual({ situacao: "ilegivel" });
    expect(interpretarLeitura("20")).toEqual({ situacao: "ok", texto: "20" });
  });
});

describe("mensagem não se perde", () => {
  it("Gemini fora: fica na fila, é refeita e responde uma vez só", async () => {
    gemini = () => null;
    await mandar(evento({ text: "vocês abrem hoje?" }));
    expect(enviadas).toEqual([]);
    expect(banco.chatbot_eventos_direct).toHaveLength(1);
    gemini = () => "Abrimos sim!";
    envelhecer("chatbot_eventos_direct", "atualizado_em", 3);
    await correndo(reprocessarEventosPendentes(clienteFalso));
    await correndo(reprocessarEventosPendentes(clienteFalso));
    expect(enviadas).toEqual(["Abrimos sim!"]);
    expect(banco.chatbot_eventos_direct).toHaveLength(0);
    expect(banco.chatbot_atendimentos).toHaveLength(1);
  });
  it("se o bot já falou com a pessoa, não repete e registra a interrupção", async () => {
    gemini = () => null;
    await mandar(evento({ text: "oi" }));
    banco.chatbot_direct_mids_enviados.push({ mid: "z", cliente_id: "cli", enviado_em: new Date(Date.now() + 1000).toISOString() });
    envelhecer("chatbot_eventos_direct", "atualizado_em", 3);
    gemini = () => "de novo";
    await correndo(reprocessarEventosPendentes(clienteFalso));
    expect(enviadas).toEqual([]);
    expect(banco.chatbot_eventos_direct).toHaveLength(0);
    expect(ultimo().status).toBe("erro");
  });
  it("áudio que falha 3 vezes: pede pra escrever e para", async () => {
    gemini = () => null;
    await mandar(audio());
    for (let i = 0; i < 4; i++) { envelhecer("chatbot_eventos_direct", "atualizado_em", 3); await correndo(reprocessarEventosPendentes(clienteFalso)); }
    expect(enviadas).toEqual(["Não consegui entender o seu áudio por aqui. Pode me escrever, por favor?"]);
  });
  it("a mesma mensagem entregue duas vezes é atendida uma vez", async () => {
    const e = evento({ text: "oi" });
    await mandar(e); await mandar(e);
    expect(enviadas).toHaveLength(1);
  });
});

describe("histórico de atendimentos", () => {
  it("reserva guarda as mensagens que o cliente recebeu", async () => {
    banco.chatbot_account_settings[0].reserva_msg_inicial = "Oi! Vamos reservar sua mesa.";
    await mandar(evento({ text: "quero reserva" }));
    expect(enviadas).toHaveLength(2);
    expect(ultimo()).toMatchObject({ tipo_resposta: "reserva", resposta_enviada: enviadas.join("\n\n") });
    expect(ultimo().resposta_enviada).toMatch(/Pra qual dia.*Hoje/s);
  });
  it("palavra-chave e Gemini continuam como eram", async () => {
    await mandar(evento({ text: "cardápio" }));
    expect(ultimo()).toMatchObject({ tipo_resposta: "palavra_chave", resposta_enviada: "LINK DO CARDÁPIO" });
    await mandar(evento({ text: "vocês têm estacionamento?" }));
    expect(ultimo()).toMatchObject({ tipo_resposta: "gemini", resposta_enviada: "resposta do gemini" });
  });
});

describe("dia fechado", () => {
  it("o aviso de fechado hoje é a última coisa que o Gemini lê, e some no dia comum", async () => {
    let regras = "";
    gemini = (c) => ((regras = c.system_instruction.parts[0].text), "ok");
    await mandar(evento({ text: "Boa noite" }));
    expect(regras).not.toMatch(/FECHADOS O DIA TODO/);
    banco.chatbot_account_settings[0].reserva_datas_bloqueadas = "23/12/2026";
    await mandar(evento({ text: "até que horas ficam abertos hoje?" }));
    expect(regras.split("\n\n").at(-1)).toMatch(/HOJE, 23\/12\/2026 \(quarta-feira\), ESTAMOS FECHADOS O DIA TODO/);
  });
});

describe("reserva: entende tudo de uma vez e não erra a data", () => {
  // Hoje é quarta-feira, 23/12/2026, meio-dia.
  const config = () => banco.chatbot_account_settings[0];
  const conversa = () => banco.chatbot_conversations[0];
  /** Escreve e devolve só o que o bot respondeu. */
  const dizer = async (text: string) => (await mandar(evento({ text })), enviadas.splice(0).join(" ~ "));
  const tocar = async (payload: string, titulo = "x") => (await mandar(toque(payload, titulo)), enviadas.splice(0).join(" ~ "));
  const naEtapa = (etapa_atual: string, dados: any = {}) =>
    banco.chatbot_conversations.push({ id: "v", account_id: "c1", instagram_scoped_id: "cli", fluxo_atual: "reserva", etapa_atual, dados_coletados: { nome: "Ana Souza", ...dados }, atualizado_em: new Date().toISOString() });
  const COMPLETA = { data_reserva: "2026-12-26", data_reserva_br: "26/12/2026", periodo: "jantar", quantidade_pessoas: 4, whatsapp: "15 99999-8888" };
  const reservada = (extra: any = {}) => banco.chatbot_reservations.push({ id: "r1", account_id: "c1", instagram_scoped_id: "cli", confirmado_em: new Date().toISOString(), ...COMPLETA, ...extra });

  it("dia, período e pessoas na primeira mensagem: só falta o WhatsApp", async () => {
    config().reserva_msg_inicial = "Olá! Bora reservar?";
    expect(await dizer("Boa tarde, quero fazer uma reserva pra sábado à noite, 4 pessoas")).toBe(
      "Olá! Bora reservar? ~ Anotei: sábado, 26/12, jantar, 4 pessoas.\n\nQual o melhor WhatsApp pra contato?"
    );
    expect(await dizer("15 99999-8888")).toBe(
      "📋 Confirmando:\n4 pessoas, dia 26/12/2026 (sábado), jantar. ~ Posso confirmar? [Sim, confirmar|Não, cancelar]"
    );
    expect(await tocar("RESERVA_CONFIRMAR_SIM", "Sim, confirmar")).toMatch(/Reserva confirmada/);
    expect(banco.chatbot_reservations).toMatchObject([{ data_reserva: "2026-12-26", periodo: "jantar", quantidade_pessoas: 4, whatsapp: "15 99999-8888" }]);
    expect(banco.chatbot_conversations).toHaveLength(0);
  });
  it("uma resposta por vez continua como era, sem repetir o que foi tocado", async () => {
    expect(await dizer("reserva")).toBe("Pra qual dia você quer reservar? Toque num botão abaixo ou escreva a data, tipo 25/12. [Hoje|Amanhã|Outro dia]");
    expect(await tocar("RESERVA_DATA_AMANHA", "Amanhã")).toBe("É pro Almoço ou Jantar? [Almoço|Jantar]");
    expect(await tocar("RESERVA_PERIODO_JANTAR", "Jantar")).toBe("Pra quantas pessoas é a reserva?");
    expect(await dizer("4")).toBe("Qual o melhor WhatsApp pra contato?");
    expect(conversa().dados_coletados).toMatchObject({ data_reserva: "2026-12-24", periodo: "jantar", quantidade_pessoas: 4 });
  });
  it("a pessoa responde fora de ordem e nada se perde", async () => {
    await dizer("reserva");
    expect(await dizer("para casal")).toMatch(/^Anotei: 2 pessoas\.\n\nPra qual dia/);
    expect(await dizer("hoje à noite")).toBe("Anotei: quarta-feira, 23/12, jantar, 2 pessoas.\n\nQual o melhor WhatsApp pra contato?");
  });
  it("telefone nunca vira número de pessoas", async () => {
    naEtapa("pessoas", { ...COMPLETA, quantidade_pessoas: undefined, whatsapp: undefined });
    expect(await dizer("15999998888 3 pessoas")).toMatch(/3 pessoas, dia 26\/12\/2026/);
    expect(conversa()).toMatchObject({ etapa_atual: "confirmacao", dados_coletados: { quantidade_pessoas: 3, whatsapp: "15999998888" } });
  });
  it("na confirmação dá pra corrigir, e despedida não é correção", async () => {
    naEtapa("confirmacao", COMPLETA);
    expect(await dizer("sim, mas somos 5")).toMatch(/Confirmando:\n5 pessoas, dia 26\/12\/2026 \(sábado\), jantar\. ~ Posso confirmar/);
    expect(await dizer("pode ser mais cedo?")).toMatch(/^Por aqui eu só anoto o dia, o período e o número de pessoas\. Pra mudar um deles, é só escrever\. Posso confirmar assim\? \[Sim/);
    expect(banco.chatbot_reservations).toHaveLength(0);
    expect(await dizer("Sim! Até amanhã")).toMatch(/Reserva confirmada/);
    expect(banco.chatbot_reservations).toMatchObject([{ data_reserva: "2026-12-26", quantidade_pessoas: 5 }]);
  });
  it("não, e outro dia: pergunta o dia em vez de encerrar", async () => {
    naEtapa("confirmacao", COMPLETA);
    expect(await dizer("não, quero outro dia")).toMatch(/^Pra qual dia\?/);
    expect(await dizer("domingo")).toMatch(/Confirmando:\n4 pessoas, dia 27\/12\/2026 \(domingo\), jantar/);
  });
  it("data longe: confere antes de seguir", async () => {
    naEtapa("data_customizada");
    expect(await dizer("15/09")).toBe("Só pra conferir: 15/09/2027 é quarta-feira, daqui a 266 dias. É essa data mesmo? [Sim, é essa|Não, outra data]");
    expect(await tocar("RESERVA_DATA_OUTRO", "Não, outra data")).toBe("Pra qual dia? Pode escrever a data, tipo 25/12, ou o dia da semana.");
    expect(await dizer("15/09")).toMatch(/É essa data mesmo/);
    expect(await dizer("é essa mesmo")).toMatch(/É pro Almoço ou Jantar/);
    expect(conversa().dados_coletados.data_reserva).toBe("2027-09-15");
  });
  it("dia da semana que não bate com a data: pergunta qual dos dois", async () => {
    naEtapa("data");
    expect(await dizer("domingo 26/12")).toBe("26/12 é sábado, e você falou domingo. Qual dos dois dias? [Sábado, 26/12|Domingo, 27/12]");
    expect(await tocar("RESERVA_DIA_2026-12-27", "Domingo, 27/12")).toMatch(/É pro Almoço ou Jantar/);
    expect(conversa().dados_coletados).toMatchObject({ data_reserva: "2026-12-27", data_reserva_br: "27/12/2026" });
  });
  it("entre os dois dias, responder só o nome vale o dia mostrado, não o da semana que vem", async () => {
    naEtapa("data");
    expect(await dizer("sábado 17/01")).toBe("17/01 é domingo, e você falou sábado. Qual dos dois dias? [Sábado, 16/01|Domingo, 17/01]");
    expect(await dizer("sábado")).toMatch(/^Anotei: sábado, 16\/01\./);
    expect(conversa().dados_coletados).toMatchObject({ data_reserva: "2027-01-16" });
    expect(conversa().dados_coletados.dias_em_duvida).toBeUndefined();
  });
  it("sábado dito num sábado: pergunta qual, e depois não pergunta de novo", async () => {
    vi.setSystemTime(new Date("2026-12-26T14:00:00Z")); // sábado, 11h
    expect(await dizer("reserva pra sábado à noite, 4 pessoas")).toBe("Só pra não errar: qual sábado? [Sábado, 26/12|Sábado, 02/01]");
    expect(await tocar("RESERVA_DIA_2027-01-02", "Sábado, 02/01")).toBe("Qual o melhor WhatsApp pra contato?");
    expect(await dizer("vocês abrem sábado?")).toMatch(/^Ainda preciso do seu WhatsApp/);
    expect(await dizer("15 99999-8888, sábado")).toMatch(/Confirmando:\n4 pessoas, dia 02\/01\/2027 \(sábado\), jantar/);
    expect(await dizer("Sim, sábado que vem!")).toMatch(/Reserva confirmada/);
    expect(banco.chatbot_reservations).toMatchObject([{ data_reserva: "2027-01-02", quantidade_pessoas: 4 }]);
  });
  it("sexta que vem: na confirmação, um não reabre a pergunta em vez de encerrar", async () => {
    naEtapa("confirmacao", COMPLETA); // sábado, 26/12
    expect(await dizer("não, sábado que vem")).toBe("Só pra não errar: qual sábado? [Sábado, 26/12|Sábado, 02/01]");
    expect(await dizer("dia 2")).toMatch(/Confirmando:\n4 pessoas, dia 02\/01\/2027/);
    expect(await dizer("melhor na próxima quarta")).toBe("Só pra não errar: qual quarta-feira? [Quarta-feira, 23/12|Quarta-feira, 30/12]");
    expect(await dizer("30/12")).toMatch(/Confirmando:\n4 pessoas, dia 30\/12\/2026/);
  });
  it("dos dois dias, só um aberto: diz qual não dá e confere o outro. Nenhum: explica", async () => {
    vi.setSystemTime(new Date("2026-12-26T14:00:00Z")); // sábado, 11h
    config().reserva_datas_bloqueadas = "01/01/2027, 02/01/2027";
    const CONFERE = "Não estamos aceitando reservas pra sexta-feira, 01/01.\n\nSó pra conferir: 08/01/2027 é sexta-feira, daqui a 13 dias. É essa data mesmo? [Sim, é essa|Não, outra data]";
    expect(await dizer("reserva pra sexta que vem, jantar, 4 pessoas")).toBe(CONFERE);
    expect(await dizer("boa noite")).toMatch(/^Só pra conferir: 08\/01\/2027 é sexta-feira/); // não vale como sim
    expect(await dizer("Sim")).toBe("Qual o melhor WhatsApp pra contato?");
    expect(conversa().dados_coletados).toMatchObject({ data_reserva: "2027-01-08", periodo: "jantar", quantidade_pessoas: 4 });
    expect(await dizer("melhor sábado")).toMatch(/^Não estamos aceitando reservas pra sábado, 02\/01\.\n\nSó pra conferir: 26\/12\/2026 é sábado, hoje\. É essa data mesmo\?/);
    expect(await dizer("não, dia 28")).toMatch(/^Anotei: segunda-feira, 28\/12, jantar, 4 pessoas\./);
    banco.chatbot_conversations = [];
    config().reserva_cutoff_horario = "10:00";
    expect(await dizer("reserva pra sábado")).toMatch(/^Nossas reservas de hoje já encerraram, mas posso te ajudar pra outro dia\.\n\nPra qual dia/);
    banco.chatbot_conversations = [];
    config().reserva_datas_bloqueadas = "01/01/2027, 08/01/2027";
    expect(await dizer("reserva pra sábado, jantar, 4 pessoas")).toMatch(/^Nossas reservas de hoje já encerraram, mas posso te ajudar pra outro dia\.\n\nSó pra conferir: 02\/01\/2027 é sábado, daqui a 7 dias/);
    expect(await tocar("RESERVA_DATA_CERTA", "Sim, é essa")).toBe("Qual o melhor WhatsApp pra contato?");
    banco.chatbot_conversations = [];
    expect(await dizer("reserva pra próxima sexta")).toMatch(/^Não estamos aceitando reservas pra sexta-feira, 01\/01\.\n\nPra qual dia/);
  });
  it("pede mesa com outras palavras, ou escreve reserva errado: abre a reserva igual", async () => {
    gemini = () => "NÃO ERA PRA RESPONDER";
    for (const [frase, resposta] of [
      ["Queria uma mesa", /^Pra qual dia/],
      ["Mesa para 6 pessoas", /^Anotei: 6 pessoas\.\n\nPra qual dia/],
      ["Boa noite, dá pra resevar pra sábado à noite, 4 pessoas?", /^Anotei: sábado, 26\/12, jantar, 4 pessoas\.\n\nQual o melhor WhatsApp/],
      ["Seria possível reserve uma mesa pra 5 e um bebê?", /^Pra qual dia/],
      ["Queria uma mesa pra 4, dá pra aumentar depois?", /^Anotei: 4 pessoas\.\n\nPra qual dia/],
    ] as const) {
      expect(await dizer(frase)).toMatch(resposta);
      banco.chatbot_conversations = [];
    }
    // Escrito errado também muda e cancela a reserva que já existe.
    reservada();
    expect(await dizer("quero alterar minha resrva")).toMatch(/^Achei sua reserva/);
    banco.chatbot_conversations = [];
    expect(await dizer("quero cancelar minha reseva")).toMatch(/^Você quer cancelar|Sim, cancelar/);
  });
  it("mesa que não é pedido de reserva continua com o atendimento normal", async () => {
    gemini = () => "ok";
    for (const frase of ["estou na mesa 12, pode me ajudar?", "quanto fica uma mesa pra 4?", "queria uma mesa agora, tem fila?"]) expect(await dizer(frase)).toBe("ok");
    // Quem já reservou fala da mesa que tem.
    reservada();
    expect(await dizer("consegue uma mesa perto da janela pra gente?")).toBe("ok");
    banco.chatbot_reservations = [];
    // Com a equipe na conversa, "mesa pra 4" é resposta pra ela.
    banco.chatbot_direct_pausas.push({ account_id: "c1", cliente_instagram_scoped_id: "cli", pausado_em: new Date().toISOString() });
    for (const frase of ["mesa pra 4 pessoas", "pode reserve pra mim"]) expect(await dizer(frase)).toBe("");
    banco.chatbot_direct_pausas = [];
    config().reserva_habilitada = false;
    expect(await dizer("queria uma mesa pra 4")).toBe("ok");
    expect(banco.chatbot_conversations).toHaveLength(0);
  });
  it("'é possível?' no meio da reserva não vai pro Gemini: o fluxo diz o que falta pra conferir", async () => {
    gemini = () => "NÃO ERA PRA RESPONDER";
    await dizer("reserva pra amanhã, 8 pessoas");
    expect(await dizer("É possível?")).toBe('Já confiro pra você! Ainda preciso saber: é pro Almoço ou Jantar? Se mudou de ideia, digite "cancelar".');
    expect(await tocar("RESERVA_PERIODO_JANTAR", "Jantar")).toBe("Qual o melhor WhatsApp pra contato?");
  });
  it("dúvida no meio da reserva: o Gemini responde e o fluxo repete o que falta", async () => {
    let regras = "";
    config().reserva_regras_texto = "Tolerância de 15 minutos.";
    await dizer("reserva pra sábado à noite");
    const FALTA = 'Ainda preciso saber quantas pessoas vão. Pode escrever só o número total. Se mudou de ideia, digite "cancelar".';
    gemini = (c) => ((regras = c.system_instruction.parts[0].text), "O rodízio é R$ 80.");
    for (const duvida of ["Quanto custa o rodízio?", "Quanto custa hoje?", "gostaria de saber se tem estacionamento", "tem mesa na parte coberta?"]) {
      expect(await dizer(duvida)).toBe(`O rodízio é R$ 80. ~ ${FALTA}`);
    }
    expect(regras).toMatch(/no MEIO de uma reserva automática por aqui \(anotado até agora: sábado, 26\/12, jantar\), AINDA NÃO confirmada.*NUNCA diga que o assunto está fora do seu conhecimento.*Tolerância de 15 minutos/s);
    expect(regras).not.toMatch(/Reservas NÃO são feitas por você|Não encontramos reserva confirmada/);
    expect(ultimo()).toMatchObject({ tipo_resposta: "reserva", status: "respondido", resposta_enviada: `O rodízio é R$ 80.\n\n${FALTA}` });
    // Gemini fora do ar ou desligado: a reserva segue como sempre foi.
    gemini = () => null;
    expect(await dizer("tem que pagar antes?")).toBe(FALTA);
    gemini = () => "NÃO ERA PRA RESPONDER";
    config().chatbot_direct_habilitado = false;
    expect(await dizer("dá pra pagar no pix?")).toBe(FALTA);
    config().chatbot_direct_habilitado = true;
    // Resposta em forma de pergunta, "?" sozinho e frase solta são só do fluxo.
    for (const frase of ["?", "boa noite", "ainda não sei"]) expect(await dizer(frase)).toBe(FALTA);
    expect(await dizer("pode ser 4 pessoas?")).toBe("Qual o melhor WhatsApp pra contato?");
    gemini = () => "Não temos desconto.";
    expect(await dizer("somos um casal, tem desconto?")).toBe("Não temos desconto. ~ Anotei: sábado, 26/12, jantar, 2 pessoas.\n\nQual o melhor WhatsApp pra contato?");
    gemini = () => "NÃO ERA PRA RESPONDER";
    await dizer("15 99999-8888");
    expect(await dizer("já está reservado?")).toMatch(/^Por aqui eu só anoto/);
    gemini = () => "Não precisa pagar antes.";
    expect(await dizer("tem que pagar antes?")).toMatch(/^Não precisa pagar antes\. ~ Por aqui eu só anoto.*Posso confirmar assim\? \[Sim, confirmar\|Não, cancelar\]$/s);
    expect(await dizer("sim")).toMatch(/^Reserva confirmada/);
    expect(await dizer("tem que pagar antes?")).toBe("Não precisa pagar antes.");
  });
  it("duas dúvidas seguidas: uma resposta só, sem perder o que veio na primeira", async () => {
    let perguntas = "";
    gemini = (c) => ((perguntas = c.contents.at(-1).parts[0].text), "É R$ 80, e aceitamos cartão.");
    naEtapa("pessoas", { ...COMPLETA, quantidade_pessoas: undefined, whatsapp: undefined });
    await correndo(Promise.all([
      mandar(evento({ text: "somos um casal, quanto custa?" })),
      new Promise((r) => setTimeout(r, 1000)).then(() => mandar(evento({ text: "aceita cartão?" }))),
    ]));
    expect(perguntas).toBe("somos um casal, quanto custa?\naceita cartão?");
    expect(enviadas.splice(0)).toEqual(["É R$ 80, e aceitamos cartão.", "Qual o melhor WhatsApp pra contato?"]);
    expect(conversa().dados_coletados.quantidade_pessoas).toBe(2); // o "casal" da primeira pergunta
    expect(banco.chatbot_mensagens_pendentes).toEqual([]);
    // Outra chamada levou a minha da fila no último instante: ela é que responde.
    setTimeout(() => (banco.chatbot_mensagens_pendentes = []), 1000);
    expect(await correndo(agruparMensagensRapidas(clienteFalso, "c1", "cli", "oi"))).toBeNull();
  });
  it("a reserva terminou enquanto o Gemini respondia a dúvida: não responde duas vezes", async () => {
    naEtapa("confirmacao", COMPLETA);
    gemini = () => ((banco.chatbot_conversations = []), "Temos estacionamento.");
    expect(await dizer("tem estacionamento?")).toBe("Temos estacionamento.");
    expect(ultimo()).toMatchObject({ tipo_resposta: "gemini", status: "respondido", resposta_enviada: "Temos estacionamento." });
  });
  it("o banco falhou na hora de confirmar: não some nada, e o mesmo botão vale na próxima", async () => {
    naEtapa("confirmacao", COMPLETA);
    const { rpc, from } = clienteFalso;
    const fora = { data: null, error: { message: "fora do ar" } };
    clienteFalso.rpc = (nome: string, p: any) => (nome === "chatbot_confirmar_reserva" ? { maybeSingle: async () => fora } : rpc(nome, p));
    expect(await tocar("RESERVA_CONFIRMAR_SIM", "Sim, confirmar")).toMatch(/^Deu um probleminha.*tentar de novo/);
    expect(conversa()).toMatchObject({ etapa_atual: "confirmacao", dados_coletados: { quantidade_pessoas: 4 } });
    clienteFalso.rpc = rpc;
    // Sem conseguir ler o limite da casa, não grava às cegas.
    clienteFalso.from = (tabela: string) => (tabela === "chatbot_account_settings" ? { select: () => ({ eq: () => ({ maybeSingle: async () => fora }) }) } : from(tabela));
    expect(await prepararConfirmacaoDeReserva(clienteFalso, "c1", COMPLETA)).toMatchObject({ ok: false, falhou: true });
    expect(banco.chatbot_reservations).toHaveLength(0);
    clienteFalso.from = from;
    expect(await tocar("RESERVA_CONFIRMAR_SIM", "Sim, confirmar")).toMatch(/Reserva confirmada/);
    expect(banco.chatbot_reservations).toHaveLength(1);
    expect(banco.chatbot_conversations).toHaveLength(0);
  });
  it("mudar a reserva na hora de confirmar é sobre a que está na tela", async () => {
    naEtapa("confirmacao", COMPLETA);
    expect(await dizer("quero mudar minha reserva pra 6 pessoas")).toMatch(/Confirmando:\n6 pessoas/);
    expect(await dizer("quero alterar a reserva")).toMatch(/Pra mudar um deles, é só escrever/);
    expect(await dizer("👍🏽")).toMatch(/Reserva confirmada/);
  });
  it("vaga que abriu na lista de espera vale só pro que foi pedido", async () => {
    naEtapa("confirmacao", { ...COMPLETA, da_lista_espera: true });
    expect(await dizer("agora somos 6")).toBe("Essa vaga é pro que você tinha pedido: 4 pessoas, dia 26/12/2026 (sábado), jantar. Posso confirmar assim? [Sim, confirmar|Não, cancelar]");
    expect(await dizer("ss pode")).toMatch(/Reserva confirmada/);
    expect(banco.chatbot_reservations).toMatchObject([{ quantidade_pessoas: 4 }]);
  });
  it("mudou de dia no meio: pergunta o dia e guarda o resto", async () => {
    naEtapa("pessoas", { data_reserva: "2026-12-26", data_reserva_br: "26/12/2026", periodo: "jantar" });
    expect(await dizer("quero reservar pra outro dia")).toMatch(/^Pra qual dia\?/);
    expect(await dizer("domingo, somos 3")).toBe("Anotei: domingo, 27/12, jantar, 3 pessoas.\n\nQual o melhor WhatsApp pra contato?");
  });
  it("dia bloqueado, dia fechado e hoje encerrado: explica e pergunta de novo", async () => {
    Object.assign(config(), { reserva_datas_bloqueadas: "24/12/2026, 25/12/2026", reserva_dias_fechados: [0], reserva_cutoff_horario: "11:00" });
    expect(await dizer("reserva pra 25/12, 4 pessoas")).toBe(
      "Não estamos aceitando reservas pra sexta-feira, 25/12.\n\nAnotei: 4 pessoas.\n\nPra qual dia você quer reservar? Toque num botão abaixo ou escreva a data, tipo 26/12. [Outro dia]"
    );
    expect(await dizer("domingo")).toMatch(/^Não estamos aceitando reservas pra domingo, 27\/12\./);
    expect(await dizer("hoje")).toMatch(/^Nossas reservas de hoje já encerraram, mas posso te ajudar pra outro dia\.\n\nPra qual/);
    expect(await dizer("22/12/2026")).toMatch(/^Essa data já passou\./);
    expect(await dizer("sábado")).toMatch(/^Anotei: sábado, 26\/12, 4 pessoas\.\n\nÉ pro Almoço ou Jantar/);
  });
  it("depois do horário de corte já avisa que hoje não dá", async () => {
    config().reserva_cutoff_horario = "11:00";
    expect(await dizer("reserva")).toMatch(/^Nossas reservas de hoje já encerraram.*Pra qual dia.*\[Amanhã\|Outro dia\]$/s);
  });
  it("casa que só abre pro jantar não pergunta o período", async () => {
    config().reserva_periodo_almoco_habilitado = false;
    expect(await dizer("reserva pro almoço de sábado")).toBe(
      "Por aqui as reservas são só pro jantar.\n\nAnotei: sábado, 26/12, jantar.\n\nPra quantas pessoas é a reserva?"
    );
  });
  it("modo horário livre: encaixa na janela do dia e recusa o que não cabe", async () => {
    Object.assign(config(), { reserva_modo: "horario", reserva_horarios: [{ dia: 0, ativo: true, inicio: "10:00", fim: "14:00" }, { dia: 6, ativo: true, inicio: "16:00", fim: "22:00" }, { dia: 1, ativo: false, inicio: "16:00", fim: "22:00" }] });
    expect(await dizer("reserva pras 8, 6 pessoas")).toMatch(/^Anotei: 20:00, 6 pessoas\./);
    expect(await dizer("sábado")).toBe("Anotei: sábado, 26/12, 20:00, 6 pessoas.\n\nQual o melhor WhatsApp pra contato?");
    expect(await dizer("melhor às 15h")).toBe("Pra sábado, 26/12 o horário é das 16:00 às 22:00.\n\nPra que horário você quer reservar? (ex: 20h, 20:00)");
    expect(await dizer("19.30")).toMatch(/19:30/);
    expect(await dizer("segunda")).toMatch(/^Não estamos aceitando reservas pra segunda-feira, 28\/12\./);
  });
  it("horário de hoje que já passou não vale", async () => {
    Object.assign(config(), { reserva_modo: "horario", reserva_horarios: [{ dia: 3, ativo: true, inicio: "10:00", fim: "22:00" }] });
    expect(await dizer("reserva pra hoje às 11h")).toMatch(/^Esse horário já passou\./);
    vi.setSystemTime(new Date("2026-12-24T01:30:00Z")); // 22h30: o expediente de hoje já terminou
    expect(await dizer("reserva pra hoje às 20h")).toMatch(/^Nossas reservas de hoje já encerraram/);
  });
  it("dia lotado pedido logo na primeira mensagem: avisa e oferece a lista", async () => {
    config().reserva_msg_inicial = "Olá!";
    reservada({ instagram_scoped_id: "outra", quantidade_pessoas: 10 });
    expect(await dizer("reserva pra sábado à noite, 4 pessoas")).toMatch(/^Olá! ~ Nossas reservas do dia já estão encerradas.* ~ Se abrir uma vaga nesse dia, quer que eu te avise\?/);
    expect(conversa()).toMatchObject({ etapa_atual: "lista_espera", dados_coletados: { quantidade_pessoas: 4 } });
  });
  it("a palavra reserva no meio não recomeça; pedir uma reserva de novo recomeça", async () => {
    naEtapa("confirmacao", COMPLETA);
    expect(await dizer("queria reservar no primeiro salão, reserva perto da janela")).toMatch(/^Por aqui eu só anoto/);
    expect(await dizer("pode confirmar a reserva")).toMatch(/Reserva confirmada/);
    naEtapa("whatsapp", { ...COMPLETA, whatsapp: undefined });
    expect(await dizer("quero reserva na mesa da janela")).toBe('Ainda preciso do seu WhatsApp, com DDD. Se mudou de ideia, digite "cancelar".');
    expect(await dizer("quero fazer uma reserva")).toMatch(/^Pra qual dia/);
    expect(conversa().dados_coletados.quantidade_pessoas).toBeUndefined();
  });
  it("cancelar no meio encerra, e avisa que a reserva já feita continua de pé", async () => {
    naEtapa("pessoas", { data_reserva: "2026-12-27" });
    reservada();
    expect(await dizer("quero cancelar a reserva")).toBe(
      "Sem problema, fica pra próxima! Se quiser reservar depois, é só chamar de novo.\n\nSua reserva de sábado, 26/12, jantar, 4 pessoas continua valendo. Pra cancelar essa também, escreva \"cancelar reserva\"."
    );
    expect(banco.chatbot_conversations).toHaveLength(0);
    expect(banco.chatbot_reservations).toHaveLength(1);
  });
  it("fora do fluxo, falar da reserva feita não abre outra: o Gemini responde sabendo dela", async () => {
    let regras = "";
    gemini = (c) => ((regras = c.system_instruction.parts[0].text), "ok");
    reservada();
    for (const frase of ["minha reserva foi cancelada?", "já fiz a reserva, tá certo?", "vamos sem reserva mesmo"]) {
      expect(await dizer(frase)).toBe("ok");
    }
    expect(regras).toMatch(/TEM uma reserva confirmada aqui: sábado, 26\/12, jantar, 4 pessoas\..*NUNCA diga que cancelou.*escrever "cancelar reserva".*alterar reserva/s);
    expect(banco.chatbot_conversations).toHaveLength(0);
    banco.chatbot_reservations = [];
    // Sem reserva pelo Direct, quem resolve é a casa: o Gemini passa o telefone.
    for (const frase of ["vocês têm estacionamento?", "quero cancelar a reserva"]) {
      expect(await dizer(frase)).toBe("ok");
      expect(regras).toMatch(/Não encontramos reserva confirmada.*Se ele quiser cancelar.*passe o telefone/s);
      expect(regras).not.toMatch(/escrever "cancelar reserva"/);
    }
  });
  it("quem já reservou e pergunta sobre a reserva não começa outra", async () => {
    gemini = () => "ok";
    reservada();
    for (const frase of ["A reserva vai estar em que nome", "a reserva ficou pra que horas?"]) expect(await dizer(frase)).toBe("ok");
    expect(banco.chatbot_conversations).toHaveLength(0);
    // Sem reserva nenhuma, ou pedindo de novo, o fluxo começa como sempre.
    expect(await dizer("quero fazer outra reserva em nome do meu pai")).toMatch(/Pra qual dia/);
    banco.chatbot_conversations = [];
    banco.chatbot_reservations = [];
    expect(await dizer("a reserva é pra sábado à noite")).toMatch(/^Anotei: sábado/);
  });
  it("mudar a reserva: data e horário nunca viram número de pessoas", async () => {
    reservada({ cliente_nome: "Ana Souza" });
    expect(await dizer("quero mudar minha reserva")).toMatch(/^Achei sua reserva: sábado, 26\/12, jantar, 4 pessoas\. Quantas pessoas vão ser no total\?/);
    expect(await dizer("quero mudar pro dia 20/12")).toMatch(/^Quantas pessoas vão ser no total\?/);
    expect(await dizer("as 19:00")).toMatch(/^Quantas pessoas vão ser no total\?/);
    expect(await dizer("quero mudar a reserva pro dia 27")).toMatch(/^Quantas pessoas vão ser no total\?/);
    expect(banco.chatbot_reservations[0].quantidade_pessoas).toBe(4);
    expect(await dizer("ao invés de 4, serão 6")).toBe("Prontinho, atualizei sua reserva pra 6 pessoas.");
    expect(banco.chatbot_reservations[0].quantidade_pessoas).toBe(6);
    expect(banco.chatbot_reservas_log).toMatchObject([
      { account_id: "c1", reserva_id: "r1", cliente_nome: "Ana Souza", autor: "Cliente, pelo Direct", acao: "editado", detalhe: "quantidade de pessoas alterada de 4 para 6" },
    ]);
  });
  it("mudar a reserva com o banco fora do ar: não diz que não achou, e responde na próxima tentativa", async () => {
    reservada();
    const { from } = clienteFalso;
    for (const tabela of ["chatbot_reservations", "chatbot_conversations"]) {
      clienteFalso.from = (t: string) => {
        const q = from(t);
        if (t === tabela) for (const acao of ["order", "upsert"]) q[acao] = () => (q.then = (ok: any) => Promise.resolve({ data: null, error: { message: "fora do ar" } }).then(ok), q);
        return q;
      };
      expect(await dizer("quero mudar minha reserva")).toBe("");
      clienteFalso.from = from;
      envelhecer("chatbot_eventos_direct", "atualizado_em", 3);
      await correndo(reprocessarEventosPendentes(clienteFalso));
      expect(enviadas.splice(0)[0]).toMatch(/^Achei sua reserva: sábado, 26\/12/);
      expect(conversa()).toMatchObject({ fluxo_atual: "alterar_reserva" });
      banco.chatbot_conversations = [];
      banco.chatbot_direct_mids_enviados = [];
    }
  });
  it("botão tocado 2 horas depois ainda vale, se o dia ainda dá", async () => {
    naEtapa("confirmacao", COMPLETA);
    envelhecer("chatbot_conversations", "atualizado_em", 120);
    expect(await tocar("RESERVA_CONFIRMAR_SIM", "Sim, confirmar")).toMatch(/Reserva confirmada/);
    expect(await tocar("RESERVA_CONFIRMAR_SIM", "Sim, confirmar")).toBe("Sua reserva está confirmada: sábado, 26/12, jantar, 4 pessoas.");
    expect(await tocar("RESERVA_CONFIRMAR_NAO", "Não, cancelar")).toBe(
      "Sua reserva está confirmada: sábado, 26/12, jantar, 4 pessoas. Quer cancelar? [Sim, cancelar|Não, manter]"
    );
    expect(banco.chatbot_reservations).toHaveLength(1);
  });
  it("botão de um pedido que já passou começa de novo, sem confirmar no dia errado", async () => {
    naEtapa("confirmacao", { ...COMPLETA, data_reserva: "2026-12-22" });
    envelhecer("chatbot_conversations", "atualizado_em", 1500);
    expect(await tocar("RESERVA_CONFIRMAR_SIM", "Sim, confirmar")).toMatch(/^Esse pedido de reserva já expirou.* ~ Pra qual dia/);
    expect(banco.chatbot_reservations).toHaveLength(0);
    banco.chatbot_conversations = [];
    expect(await tocar("RESERVA_DATA_HOJE", "Hoje")).toBe("É pro Almoço ou Jantar? [Almoço|Jantar]");
    expect(conversa().dados_coletados.data_reserva).toBe("2026-12-23");
  });
  it("texto solto depois de 1 hora continua indo pro atendimento normal", async () => {
    naEtapa("pessoas", { data_reserva: "2026-12-26" });
    envelhecer("chatbot_conversations", "atualizado_em", 70);
    expect(await dizer("vocês têm estacionamento?")).toBe("resposta do gemini");
    expect(banco.chatbot_conversations).toHaveLength(0);
  });
  it("reservas pausadas: nem a palavra nem um botão antigo abrem uma", async () => {
    Object.assign(config(), { reserva_pausa_ativa: true, reserva_pausa_mensagem: "Voltamos em janeiro." });
    expect(await dizer("reserva pra hoje")).toBe("Voltamos em janeiro.");
    expect(await tocar("RESERVA_DATA_HOJE", "Hoje")).toBe("Voltamos em janeiro.");
    expect(banco.chatbot_conversations).toHaveLength(0);
  });
});

describe("o cliente cancela a reserva pelo Direct", () => {
  const dizer = async (text: string) => (await mandar(evento({ text })), enviadas.splice(0).join(" ~ "));
  const tocar = async (payload: string, titulo = "x") => (await mandar(toque(payload, titulo)), enviadas.splice(0).join(" ~ "));
  const reservada = (extra: any = {}) =>
    banco.chatbot_reservations.push({
      id: "r1", account_id: "c1", instagram_scoped_id: "cli", cliente_nome: "Ana Souza", cliente_instagram_username: "ana", whatsapp: "15 99999-8888",
      data_reserva: "2026-12-26", periodo: "jantar", quantidade_pessoas: 4, sheet_sincronizado: false, confirmado_em: new Date().toISOString(), ...extra,
    });
  const PERGUNTA = "Achei sua reserva: sábado, 26/12, jantar, 4 pessoas. Quer cancelar? [Sim, cancelar|Não, manter]";
  const CANCELEI = "Prontinho, cancelei sua reserva de sábado, 26/12, jantar, 4 pessoas. Obrigado por avisar! Se quiser marcar outro dia, é só chamar.";
  const CONTINUA = "Combinado! Sua reserva continua valendo: sábado, 26/12, jantar, 4 pessoas.";
  const JA_SAIU = "Essa reserva já não está mais em aberto por aqui. Se quiser fazer outra, é só chamar.";
  const reservas = () => banco.chatbot_reservations.map((r) => r.id);

  it("pergunta antes, cancela no botão, avisa a equipe e deixa no log", async () => {
    reservada();
    const somas: any[] = [];
    const rpc = clienteFalso.rpc;
    clienteFalso.rpc = (nome: string, p: any) => (nome === "incrementar_reserva_totais_acumulados" && somas.push([p.p_delta_reservas, p.p_delta_pessoas]), rpc(nome, p));
    expect(await dizer("Oi gostaria de cancelar a reserva por favor")).toBe(PERGUNTA);
    expect(reservas()).toEqual(["r1"]);
    expect(await tocar("RESERVA_CANCELAR_SIM_r1", "Sim, cancelar")).toBe(CANCELEI);
    expect(reservas()).toEqual([]);
    expect(banco.chatbot_conversations).toEqual([]);
    expect(banco.chatbot_reservas_log).toMatchObject([
      { account_id: "c1", reserva_id: "r1", cliente_nome: "Ana Souza", autor: "Cliente, pelo Direct", acao: "cancelado", detalhe: "Reserva cancelada: sábado, 26/12, jantar, 4 pessoas" },
    ]);
    expect(pushDeCancelada.mock.calls.map((c) => c.slice(1))).toEqual([["c1", "Ana Souza", "sábado, 26/12, jantar, 4 pessoas"]]);
    expect(somas).toEqual([[-1, -4]]);
    expect(ultimo()).toMatchObject({ tipo_resposta: "reserva", status: "respondido" });
    // Toque repetido, ou arrependimento tarde demais: nada em dobro e nenhuma promessa falsa.
    expect(await tocar("RESERVA_CANCELAR_SIM_r1", "Sim, cancelar")).toBe(JA_SAIU);
    expect(await tocar("RESERVA_CANCELAR_NAO_r1", "Não, manter")).toBe(JA_SAIU);
    expect(pushDeCancelada).toHaveBeenCalledTimes(1);
    expect(somas).toHaveLength(1);
    expect(banco.chatbot_reservas_log).toHaveLength(1);
  });
  it("por escrito também: sim cancela, não mantém", async () => {
    reservada();
    expect(await dizer("Cancelar")).toBe(PERGUNTA);
    expect(await dizer("não, obrigada")).toBe(CONTINUA);
    expect(await dizer("vou ter que desmarcar")).toBe(PERGUNTA);
    expect(await tocar("RESERVA_CANCELAR_NAO_r1", "Não, manter")).toBe(CONTINUA);
    expect(reservas()).toEqual(["r1"]);
    await dizer("cancelar");
    expect(await dizer("Sim, infelizmente não vamos conseguir ir")).toBe(CANCELEI);
    expect(reservas()).toEqual([]);
  });
  it("mudou de assunto: um sim dado depois a outra pergunta não cancela, só o botão", async () => {
    reservada();
    await dizer("cancelar");
    expect(await dizer("vocês têm estacionamento?")).toBe("resposta do gemini");
    expect(await dizer("sim")).toBe("resposta do gemini");
    expect(reservas()).toEqual(["r1"]);
    await dizer("cancelar");
    envelhecer("chatbot_conversations", "atualizado_em", 70);
    expect(await dizer("sim")).toBe("resposta do gemini");
    expect(reservas()).toEqual(["r1"]);
    expect(await tocar("RESERVA_CANCELAR_SIM_r1", "Sim, cancelar")).toBe(CANCELEI);
  });
  it("botão antigo de confirmar, tocado com a pergunta aberta, não é lido como sim", async () => {
    reservada();
    await dizer("cancelar");
    expect(await tocar("RESERVA_CONFIRMAR_SIM", "Sim, confirmar")).toBe("Sua reserva está confirmada: sábado, 26/12, jantar, 4 pessoas.");
    await dizer("cancelar");
    expect(await tocar("BOTAO_DE_OUTRO_SISTEMA", "Sim")).toBe("resposta do gemini");
    expect(reservas()).toEqual(["r1"]);
  });
  it("não é pedido de cancelamento: segue o atendimento normal", async () => {
    reservada();
    for (const frase of ["não quero cancelar, é só uma dúvida", "cancelaram minha reserva?", "quero cancelar meu pedido do ifood", "o show foi cancelado?"]) {
      expect(await dizer(frase)).toBe("resposta do gemini");
    }
    banco.chatbot_reservations = [];
    expect(await dizer("cancelar")).toBe("resposta do gemini");
    expect(banco.chatbot_conversations).toEqual([]);
  });
  it("duas reservas: pergunta qual, e diz que a outra continua", async () => {
    reservada();
    reservada({ id: "r2", data_reserva: "2026-12-28", periodo: "almoco", quantidade_pessoas: 2 });
    const QUAL = "Qual reserva você quer cancelar?\n\n1. sábado, 26/12, jantar, 4 pessoas\n2. segunda-feira, 28/12, almoço, 2 pessoas [1. sábado, 26/12|2. segunda, 28/12]";
    const ESTA = "A reserva é esta: segunda-feira, 28/12, almoço, 2 pessoas. Quer cancelar? [Sim, cancelar|Não, manter]";
    expect(await dizer("quero cancelar minha reserva")).toBe(QUAL);
    expect(await tocar("RESERVA_CANCELAR_QUAL_r2", "2. segunda, 28/12")).toBe(ESTA);
    expect(await dizer("não")).toBe("Combinado! Sua reserva continua valendo: segunda-feira, 28/12, almoço, 2 pessoas.");
    await dizer("quero cancelar minha reserva");
    expect(await dizer("a 2")).toBe(ESTA);
    expect(await dizer("sim")).toBe(
      "Prontinho, cancelei sua reserva de segunda-feira, 28/12, almoço, 2 pessoas. Obrigado por avisar! A de sábado, 26/12, jantar, 4 pessoas continua valendo."
    );
    expect(reservas()).toEqual(["r1"]);
  });
  it("mudando o número de pessoas: cancelar pergunta, sair deixa como está", async () => {
    reservada();
    await dizer("quero mudar minha reserva");
    expect(await dizer("na verdade quero cancelar")).toBe(PERGUNTA);
    expect(await dizer("não")).toBe(CONTINUA);
    await dizer("quero mudar minha reserva");
    expect(await dizer("sair")).toBe('Sem problema, não mudei nada: sua reserva continua valendo. Se era pra cancelar, escreva "cancelar reserva".');
    expect(reservas()).toEqual(["r1"]);
  });
  it("no meio de uma reserva nova, o botão de cancelar a antiga não apaga a nova", async () => {
    reservada();
    await dizer("quero reservar mesa pra 2 pessoas dia 30");
    expect(banco.chatbot_conversations[0]).toMatchObject({ fluxo_atual: "reserva", etapa_atual: "periodo" });
    expect(await tocar("RESERVA_CANCELAR_QUAL_r1", "1. sábado, 26/12")).toMatch(/^A reserva é esta: sábado, 26\/12/);
    expect(await tocar("RESERVA_CANCELAR_SIM_r1", "Sim, cancelar")).toBe(CANCELEI);
    expect(banco.chatbot_conversations[0]).toMatchObject({ fluxo_atual: "reserva", etapa_atual: "periodo", dados_coletados: { quantidade_pessoas: 2 } });
  });
  it("com a equipe na conversa, só o botão e o pedido claro valem", async () => {
    reservada();
    const equipeResponde = () => banco.chatbot_direct_pausas.push({ account_id: "c1", cliente_instagram_scoped_id: "cli", pausado_em: new Date().toISOString() });
    await dizer("cancelar");
    equipeResponde();
    expect(await dizer("pode sim")).toBe("");
    expect(await dizer("cancelar")).toBe("");
    expect(reservas()).toEqual(["r1"]);
    expect(await dizer("quero cancelar a reserva")).toBe(PERGUNTA);
    banco.chatbot_conversations = [];
    equipeResponde();
    expect(await tocar("RESERVA_CANCELAR_SIM_r1", "Sim, cancelar")).toBe(CANCELEI);
  });
  it("só a própria reserva, e só de hoje em diante", async () => {
    reservada({ id: "outra", instagram_scoped_id: "outra pessoa" });
    reservada({ id: "ontem", data_reserva: "2026-12-22" });
    reservada({ id: "vizinha", account_id: "c2" });
    for (const id of ["outra", "ontem", "vizinha"]) {
      expect(await tocar(`RESERVA_CANCELAR_SIM_${id}`, "Sim, cancelar")).toBe(JA_SAIU);
    }
    expect(reservas()).toEqual(["outra", "ontem", "vizinha"]);
    expect(pushDeCancelada).not.toHaveBeenCalled();
  });
  it("reservas pausadas não impedem de cancelar, e a vaga vai pra lista de espera", async () => {
    Object.assign(banco.chatbot_account_settings[0], { reserva_pausa_ativa: true });
    reservada({ quantidade_pessoas: 10 });
    await dizer("cancelar");
    expect(await dizer("sim")).toMatch(/^Prontinho, cancelei/);
    Object.assign(banco.chatbot_account_settings[0], { reserva_pausa_ativa: false });
    banco.chatbot_lista_espera.push({ id: "e1", account_id: "c1", instagram_scoped_id: "bia", cliente_nome: "Bia", data_reserva: "2026-12-26", periodo: "jantar", quantidade_pessoas: 6, whatsapp: "1", status: "aguardando", criado_em: new Date().toISOString() });
    banco.chatbot_atendimentos.push({ account_id: "c1", instagram_scoped_id: "bia", mensagem_recebida_em: new Date().toISOString() });
    await correndo(avisarListaDeEspera(clienteFalso));
    expect(enviadas[0]).toMatch(/abriu uma vaga/);
  });
  it("planilha: uma linha CANCELADA com as pessoas em negativo, só se a reserva estava lá", async () => {
    banco.chatbot_account_settings[0].google_sheet_id = "planilha";
    vi.mocked(adicionarLinhaNaPlanilha).mockClear();
    reservada();
    await tocar("RESERVA_CANCELAR_SIM_r1", "Sim, cancelar");
    expect(adicionarLinhaNaPlanilha).not.toHaveBeenCalled();
    reservada({ sheet_sincronizado: true });
    vi.mocked(adicionarLinhaNaPlanilha).mockRejectedValueOnce(new Error("Google fora"));
    expect(await tocar("RESERVA_CANCELAR_SIM_r1", "Sim, cancelar")).toBe(CANCELEI);
    expect(vi.mocked(adicionarLinhaNaPlanilha).mock.calls[0][1].slice(0, 6)).toEqual(["CANCELADA: Ana Souza", "ana", "-4", "15 99999-8888", "26/12/2026", "Jantar"]);
    expect(ultimo()).toMatchObject({ status: "respondido" });
  });
  it("banco fora do ar: não diz que cancelou, e a mensagem volta pra fila", async () => {
    reservada();
    await dizer("cancelar");
    const from = clienteFalso.from;
    clienteFalso.from = (tabela: string) => {
      const q = from(tabela);
      if (tabela === "chatbot_reservations") q.delete = () => (q.then = (ok: any) => Promise.resolve({ data: null, error: { message: "fora do ar" } }).then(ok), q);
      return q;
    };
    expect(await dizer("sim")).toBe("");
    expect(banco.chatbot_eventos_direct).toHaveLength(1);
    clienteFalso.from = from;
    envelhecer("chatbot_eventos_direct", "atualizado_em", 10);
    await correndo(reprocessarEventosPendentes(clienteFalso));
    expect(enviadas).toEqual([CANCELEI]);
    expect(reservas()).toEqual([]);
    expect(banco.chatbot_conversations).toEqual([]);
  });
  it("sem o Gemini ligado, explica quem cancela em vez de abrir uma reserva nova", async () => {
    banco.chatbot_account_settings[0].chatbot_direct_habilitado = false;
    expect(await dizer("quero cancelar minha reserva")).toMatch(/^Não achei nenhuma reserva sua feita aqui pelo Direct/);
    expect(banco.chatbot_conversations).toEqual([]);
  });
  it("entende quem pede pra cancelar sem confundir outra frase", () => {
    const pede = (tipo: any, ...frases: string[]) => frases.forEach((f) => expect([f, pedeCancelamento(f)]).toEqual([f, tipo]));
    pede("solto", "cancelar", "vou ter que desmarcar", "Não vou conseguir ir, pode cancelar", "não quero mais, pode cancelar");
    pede("reserva", "Cancelar reserva", "Por gentileza, poderia cancelar a reserva? Meu acompanhante já reservou", "gostaria do cancelamento da minha mesa", "canselar a reserva", "quero excluir minha reserva", "desisti da reserva");
    pede(null, "cancelaram minha reserva?", "já cancelei a reserva", "não quero cancelar, só mudar pra 5", "não cancela minha reserva", "cancela não", "quero cancelar uma encomenda", "cancelar 2 pessoas da reserva", "tira 1 pessoa da minha reserva", "quero uma reserva", "");
    const responde = (r: any, ...frases: string[]) => frases.forEach((f) => expect([f, respondeCancelamento(f)]).toEqual([f, r]));
    responde(true, "sim", "ss", "Siiim!", "sim por favor", "pode sim", "Pode cancelar", "quero", "cancela", "infelizmente sim", "isso mesmo", "👍🏻", "sim, não quero mais");
    responde(false, "não", "n", "Não, manter", "não quero cancelar", "não precisa", "melhor não", "deixa pra lá", "cancela não, por favor", "sim, quero manter");
    responde(null, "cancela 2 pessoas", "pode cancelar duas pessoas", "sim, só 2 vão", "Sim, 4 pessoas", "sim, duas pessoas não vão", "ok", "obrigado", "sim?", "pode cancelar até que horas?", "se eu cancelar perco o sinal?", "sim, mas queria mudar pra domingo", "quero mudar o dia", "não vou mais", "não, cancela", "pode mudar pra domingo", "oi");
  });
});

describe("lista de espera e reserva parada", () => {
  const lotar = () => banco.chatbot_reservations.push({ id: "cheia", account_id: "c1", data_reserva: DATA, periodo: "jantar", quantidade_pessoas: 10 });
  const naEtapaPessoas = () => banco.chatbot_conversations.push({ id: "v", account_id: "c1", instagram_scoped_id: "cli", fluxo_atual: "reserva", etapa_atual: "pessoas", dados_coletados: { nome: "Ana Souza", data_reserva: DATA, data_reserva_br: "10/01/2099", periodo: "jantar" }, atualizado_em: new Date().toISOString() });

  it("lotou → entra na lista → abre vaga → confirma", async () => {
    lotar(); naEtapaPessoas();
    await mandar(evento({ text: "4" }));
    expect(enviadas.at(-1)).toMatch(/quer que eu te avise\? \[Sim, me avise\|Não, obrigado\]/);
    await mandar(toque("RESERVA_ESPERA_SIM", "Sim, me avise"));
    await mandar(evento({ text: "15 99999-8888" }));
    expect(enviadas.at(-1)).toMatch(/lista de espera: 4 pessoas, dia 10\/01\/2099 \(sábado\), jantar/);
    expect(banco.chatbot_conversations).toHaveLength(0);
    expect(await avisarListaDeEspera(clienteFalso)).toEqual({ avisados: 0, paraEquipe: 0 });
    banco.chatbot_reservations = [];
    expect(await avisarListaDeEspera(clienteFalso)).toEqual({ avisados: 1, paraEquipe: 0 });
    expect(await avisarListaDeEspera(clienteFalso)).toEqual({ avisados: 0, paraEquipe: 0 });
    await mandar(toque("RESERVA_CONFIRMAR_SIM", "Sim, confirmar"));
    expect(enviadas.at(-1)).toMatch(/Reserva confirmada/);
    expect(banco.chatbot_reservations).toMatchObject([{ quantidade_pessoas: 4, whatsapp: "15 99999-8888" }]);
    expect(banco.chatbot_lista_espera[0].status).toBe("atendida");
  });
  it("mudou de assunto na oferta: o atendimento normal responde", async () => {
    lotar(); naEtapaPessoas();
    await mandar(evento({ text: "4" }));
    await mandar(evento({ text: "vocês têm estacionamento?" }));
    expect(enviadas.at(-1)).toBe("resposta do gemini");
    expect(banco.chatbot_conversations).toHaveLength(0);
  });
  it("grupo maior que a casa não recebe oferta", async () => {
    lotar(); naEtapaPessoas();
    await mandar(evento({ text: "50" }));
    expect(enviadas.at(-1)).not.toMatch(/te avise/);
  });
  it("vaga aberta depois de 24h: passa pra equipe, sem mandar Direct; e não chama além dos lugares", async () => {
    const linha = (id: string, cli: string, q: number) => ({ id, account_id: "c1", instagram_scoped_id: cli, cliente_nome: "Bia", whatsapp: "119", data_reserva: DATA, periodo: "jantar", quantidade_pessoas: q, status: "aguardando", criado_em: "2026-12-20T00:00:00Z" });
    banco.chatbot_lista_espera.push(linha("a", "x", 8), linha("b", "y", 6));
    expect(await avisarListaDeEspera(clienteFalso)).toEqual({ avisados: 0, paraEquipe: 1 });
    expect(enviadas).toEqual([]);
    expect(pushDaEspera).toHaveBeenCalledTimes(1);
    expect(banco.chatbot_lista_espera.map((l) => l.status)).toEqual(["equipe", "aguardando"]);
  });
  it("lembra uma vez só quem parou, e nunca quando a equipe entrou na conversa", async () => {
    await mandar(evento({ text: "quero reserva" }));
    expect(await lembrarReservasParadas(clienteFalso)).toBe(0);
    envelhecer("chatbot_conversations", "atualizado_em", 30);
    enviadas.length = 0;
    expect(await lembrarReservasParadas(clienteFalso)).toBe(1);
    expect(enviadas[0]).toMatch(/ficou pela metade/);
    expect(enviadas[1]).toMatch(/Hoje/);
    envelhecer("chatbot_conversations", "atualizado_em", 30);
    expect(await lembrarReservasParadas(clienteFalso)).toBe(0);
    banco.chatbot_lembretes_reserva = [];
    banco.chatbot_conversations[0].humano_respondeu_em = new Date().toISOString();
    expect(await lembrarReservasParadas(clienteFalso)).toBe(0);
  });
  it("não lembra quem parou porque o dia que queria não dava, até escolher outro", async () => {
    banco.chatbot_account_settings[0].reserva_datas_bloqueadas = "24/12/2026";
    await mandar(evento({ text: "reserva pra amanhã" }));
    envelhecer("chatbot_conversations", "atualizado_em", 30);
    expect(await lembrarReservasParadas(clienteFalso)).toBe(0);
    await mandar(evento({ text: "4 pessoas" }));
    envelhecer("chatbot_conversations", "atualizado_em", 30);
    expect(await lembrarReservasParadas(clienteFalso)).toBe(0);
    await mandar(evento({ text: "então sábado" }));
    envelhecer("chatbot_conversations", "atualizado_em", 30);
    expect(await lembrarReservasParadas(clienteFalso)).toBe(1);
  });
  it("entende sim e não da oferta sem confundir outra frase", () => {
    expect(interpretarRespostaDaEspera("Sim!")).toBe(true);
    expect(interpretarRespostaDaEspera("não obrigada")).toBe(false);
    expect(interpretarRespostaDaEspera("pode ser amanhã?")).toBeNull();
  });
});

describe("reserva incluída pela equipe", () => {
  const CASA = "11111111-1111-4111-8111-111111111111", OUTRA = "22222222-2222-4222-8222-222222222222";
  const PEDIDO = { data: "2026-12-26", periodo: "jantar", pessoas: 4, nome: "Maria Teste", whatsapp: "" };
  const incluir = async (mudancas: any = {}) => {
    const r = await rotaDeIncluir(new NextRequest("https://x.test/api/reservas/nova", { method: "POST", body: JSON.stringify({ ...PEDIDO, ...mudancas }) }));
    return { status: r.status, ...(await r.json()) };
  };
  const configurar = (mudancas: any) => Object.assign(banco.chatbot_account_settings[0], mudancas);
  beforeEach(() => {
    autor = { tipo: "funcionario", autor: "caixa", contaId: CASA };
    configurar({ account_id: CASA });
    banco.chatbot_reservas_log = [];
    vi.mocked(notificarNovaReserva).mockClear();
  });

  it("grava, conta na lotação, avisa a equipe e fica no log, sem mandar nada no Direct", async () => {
    expect(await incluir({ whatsapp: "(17) 99999-0000" })).toEqual({ status: 200, ok: true, resumo: "sábado, 26/12, jantar, 4 pessoas" });
    expect(banco.chatbot_reservations).toMatchObject([{ account_id: CASA, cliente_nome: "Maria Teste", quantidade_pessoas: 4, data_reserva: "2026-12-26", periodo: "jantar", whatsapp: "(17) 99999-0000" }]);
    expect(banco.chatbot_reservations[0].instagram_scoped_id).toMatch(/^manual:[0-9a-f-]{36}$/);
    expect(banco.chatbot_reservas_log).toMatchObject([{ account_id: CASA, autor: "caixa", acao: "criado", cliente_nome: "Maria Teste", detalhe: "Reserva incluída — sábado, 26/12, jantar, 4 pessoas" }]);
    expect(notificarNovaReserva).toHaveBeenCalledOnce();
    expect(enviadas).toEqual([]);
    // Entrou na conta: com limite de 10 no jantar, mais 8 não cabem.
    expect((await incluir({ pessoas: 8, nome: "Outra" })).avisos).toEqual(["Passa da lotação: com essa reserva seriam 12 pessoas, e o limite é 10."]);
  });
  it("lotado: avisa primeiro e só grava se a equipe confirmar o que viu", async () => {
    await incluir({ pessoas: 9 });
    const aviso = await incluir({ nome: "João" });
    expect(aviso).toEqual({ status: 200, ok: false, avisos: ["Passa da lotação: com essa reserva seriam 13 pessoas, e o limite é 10."] });
    expect(banco.chatbot_reservations).toHaveLength(1);
    expect((await incluir({ nome: "João", avisosVistos: ["outra coisa"] })).ok).toBe(false);
    expect((await incluir({ nome: "João", avisosVistos: aviso.avisos })).ok).toBe(true);
    expect(banco.chatbot_reservations).toHaveLength(2);
    expect(banco.chatbot_reservas_log[1].detalhe).toMatch(/\(mesmo com o aviso: Passa da lotação/);
  });
  it("dia fechado, data bloqueada e fora do horário avisam, mas não barram", async () => {
    configurar({ reserva_dias_fechados: [6], reserva_datas_bloqueadas: "31/12/2026" });
    expect((await incluir()).avisos).toEqual(["Esse dia (sábado, 26/12) está marcado como fechado."]);
    expect((await incluir({ data: "2026-12-31" })).avisos).toEqual(["Esse dia (quinta-feira, 31/12) está marcado como fechado."]);
    configurar({ reserva_modo: "horario", reserva_datas_bloqueadas: null, reserva_horarios: [{ dia: 6, ativo: true, inicio: "16:00", fim: "22:00" }] });
    const cedo = await incluir({ periodo: "12:30" });
    expect(cedo.avisos).toEqual(["Nesse dia as reservas são das 16:00 às 22:00."]);
    expect((await incluir({ periodo: "12:30", avisosVistos: cedo.avisos })).resumo).toBe("sábado, 26/12, 12:30, 4 pessoas");
    expect((await incluir({ periodo: "20:00" })).ok).toBe(true);
  });
  it("salvar duas vezes o mesmo formulário não duplica", async () => {
    const chave = "33333333-3333-4333-8333-333333333333";
    expect((await incluir({ chave })).ok).toBe(true);
    expect((await incluir({ chave })).ok).toBe(true);
    expect(banco.chatbot_reservations).toHaveLength(1);
    expect(banco.chatbot_reservas_log).toHaveLength(1);
  });
  it("a equipe só inclui na própria casa; o administrador precisa dizer qual", async () => {
    await incluir({ conta: OUTRA });
    expect(banco.chatbot_reservations.map((r) => r.account_id)).toEqual([CASA]);
    autor = { tipo: "admin", autor: "admin@exemplo.test" };
    expect(await incluir()).toMatchObject({ status: 400, ok: false });
    expect(await incluir({ conta: "todas" })).toMatchObject({ status: 400, ok: false });
    expect((await incluir({ conta: CASA, nome: "Do painel" })).ok).toBe(true);
    autor = null;
    expect(await incluir()).toMatchObject({ status: 401, ok: false });
    expect(banco.chatbot_reservations).toHaveLength(2);
  });
  it("banco fora do ar nunca vira 'reserva anotada'", async () => {
    const rpc = clienteFalso.rpc;
    clienteFalso.rpc = (nome: string, p: any) =>
      nome === "chatbot_confirmar_reserva" ? { maybeSingle: async () => ({ data: null, error: { message: "fora" } }) } : rpc(nome, p);
    expect(await incluir()).toMatchObject({ ok: false, mensagem: "Não deu pra salvar agora. Tente de novo." });
    expect(banco.chatbot_reservas_log).toEqual([]);
  });
  it("diz o que falta, um campo por vez", () => {
    const regras = { hoje: "2026-12-23", porHorario: false, periodos: ["almoco", "jantar"] };
    const falta = (mudancas: any, r: any = regras) => oQueFaltaNaReserva({ ...PEDIDO, ...mudancas }, r);
    expect(falta({})).toBeNull();
    expect(falta({ data: "" })).toBe("Escolha o dia.");
    expect(falta({ data: "2026-12-22" })).toBe("Esse dia já passou.");
    expect(falta({ data: "2028-01-01" })).toBe("Confira o ano da reserva.");
    expect(falta({ periodo: "" })).toBe("Escolha almoço ou jantar.");
    expect(falta({ periodo: "almoco" }, { ...regras, periodos: ["jantar"] })).toBe("Escolha almoço ou jantar.");
    expect(falta({}, { ...regras, porHorario: true })).toBe("Coloque o horário.");
    for (const pessoas of [0, NaN, 2.5, -1, 501]) expect(falta({ pessoas })).toBe("Coloque quantas pessoas.");
    expect(falta({ nome: "" })).toBe("Escreva o nome.");
    expect(falta({ whatsapp: "999" })).toBe("Confira o WhatsApp: faltam números.");
    expect(falta({ whatsapp: "17 99999-0000" })).toBeNull();
  });
});

describe("resposta adiantada enquanto espera a pessoa terminar", () => {
  const pedidos: any[] = [];
  beforeEach(() => {
    pedidos.length = 0;
    gemini = (c) => (pedidos.push(c), "resposta do gemini");
  });
  it("uma mensagem só: um pedido só, feito durante a espera", async () => {
    await mandar(evento({ text: "vocês têm bolo?" }));
    expect(pedidos).toHaveLength(1);
    expect(enviadas).toEqual(["resposta do gemini"]);
  });
  it("duas seguidas: uma resposta só, com as duas perguntas", async () => {
    await correndo(Promise.all([
      mandar(evento({ text: "vocês têm bolo?" })),
      new Promise((r) => setTimeout(r, 1000)).then(() => mandar(evento({ text: "e quanto custa?" }))),
    ]));
    expect(enviadas).toEqual(["resposta do gemini"]);
    expect(pedidos.at(-1).contents.at(-1).parts[0].text).toBe("vocês têm bolo?\ne quanto custa?");
  });
  it("o bot falou com a pessoa durante a espera: refaz com o histórico novo", async () => {
    setTimeout(() => {
      banco.chatbot_direct_mids_enviados.push({ mid: "x", cliente_id: "cli", enviado_em: new Date().toISOString() });
      banco.chatbot_atendimentos.push({ account_id: "c1", instagram_scoped_id: "cli", mensagem_recebida: "oi", resposta_enviada: "Oi! Tudo bem?", tipo_resposta: "gemini", criado_em: new Date().toISOString() });
    }, 1000);
    await mandar(evento({ text: "vocês têm bolo?" }));
    expect(enviadas).toEqual(["resposta do gemini"]);
    expect(pedidos.at(-1).contents).toHaveLength(3);
    expect(pedidos.at(-1).system_instruction.parts[0].text).toMatch(/NÃO cumprimente de novo/);
  });
  it("palavra-chave não gasta pedido; conta sem configuração fica em silêncio, sem erro", async () => {
    await mandar(evento({ text: "me manda o cardápio" }));
    expect(enviadas.splice(0)).toEqual(["LINK DO CARDÁPIO"]);
    expect(pedidos).toHaveLength(0);
    Object.assign(banco.chatbot_account_settings[0], { base_conhecimento: null, reserva_habilitada: false });
    await mandar(evento({ text: "vocês têm bolo?" }));
    expect(enviadas).toEqual([]);
    expect(ultimo()).toMatchObject({ tipo_resposta: "sem_resposta", status: "sem_resposta" });
  });
});

describe("conta do shopping (responde pelo ShoppingHub)", () => {
  let doShopping: any;
  beforeEach(() => {
    process.env.SHOPPINGHUB_BRIDGE_SECRET = "s";
    banco.chatbot_accounts[0].shoppinghub = true;
    doShopping = { resposta: "Abrimos às 10h." };
    vi.stubGlobal("fetch", vi.fn(async () => Response.json(doShopping)));
  });
  it("responde; lojista autorizado e conversa com a equipe ficam em silêncio", async () => {
    await mandar(evento({ text: "que horas abre?" }));
    expect(enviadas.splice(0)).toEqual(["Abrimos às 10h."]);
    doShopping = { ignorado: true };
    await mandar(evento({ text: "oi, sou da loja" }));
    expect(enviadas).toEqual([]);
    doShopping = { resposta: "NÃO ERA PRA RESPONDER" };
    banco.chatbot_direct_pausas.push({ account_id: "c1", cliente_instagram_scoped_id: "cli", pausado_em: new Date().toISOString() });
    await mandar(evento({ text: "e amanhã?" }));
    expect(enviadas).toEqual([]);
    envelhecer("chatbot_direct_pausas", "pausado_em", 25 * 60);
    doShopping = { resposta: "Também!" };
    await mandar(evento({ text: "e amanhã?" }));
    expect(enviadas).toEqual(["Também!"]);
  });
});
