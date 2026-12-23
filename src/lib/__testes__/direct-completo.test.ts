import { beforeEach, describe, expect, it, vi } from "vitest";

// As conversas usam a espera real de 2,5s que junta mensagens seguidas.
vi.setConfig({ testTimeout: 20_000 });

// Conversas inteiras com banco em memória: só a Meta, o Gemini e os avisos são de mentira.
const enviadas: string[] = [];
let banco: Record<string, any[]>;
let gemini: (corpo: any) => string | null;
let clienteFalso: any;

vi.mock("@/lib/supabase/admin", () => ({ criarClienteAdmin: () => clienteFalso }));
vi.mock("@/lib/metaMessaging", () => {
  const registrar = (cliente: string, texto: string) => {
    enviadas.push(texto);
    banco.chatbot_direct_mids_enviados.push({ mid: `b${enviadas.length}`, cliente_id: cliente, enviado_em: new Date().toISOString() });
  };
  return {
    enviarMensagemDirect: vi.fn(async (_t: string, c: string, texto: string) => registrar(c, texto)),
    enviarMensagemComBotoes: vi.fn(async (_t: string, c: string, texto: string, b: any[]) => registrar(c, `${texto} [${b.map((x) => x.titulo).join("|")}]`)),
    buscarPerfilDoCliente: vi.fn(async () => ({ nome: "Ana Souza", username: "ana" })),
  };
});
vi.mock("@/lib/notificacoesAdmin", () => ({ notificarNovaReserva: vi.fn(), notificarLotacaoAtingida: vi.fn(), notificarLotacaoParcial: vi.fn() }));
const pushDaEspera = vi.fn();
vi.mock("@/lib/webPush", () => ({ notificarVagaNaListaDeEspera: (...a: any[]) => pushDaEspera(...a) }));
vi.mock("@/lib/email", () => ({ enviarEmailDeReclamacao: vi.fn() }));
vi.mock("@/lib/googleSheets", () => ({ adicionarLinhaNaPlanilha: vi.fn(async () => true) }));

import { cabeNoLimite } from "@/lib/reservas";
import { processarEventoDeMensagem, reprocessarEventosPendentes } from "@/lib/processarDirect";
import { avisarListaDeEspera, lembrarReservasParadas } from "@/lib/tarefasDeReserva";
import { identificarAnexo, interpretarLeitura, urlDeMidiaConfiavel } from "@/lib/midia";
import { interpretarRespostaDaEspera } from "@/lib/listaDeEspera";
import { POST as reservarPeloLink } from "@/app/api/r/[slug]/reservar/route";
import { POST as disponibilidade } from "@/app/api/r/[slug]/disponibilidade/route";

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
    let valor: any, uma = false, max = Infinity;
    const compara = (f: (a: any, b: any) => boolean) => (c: string, v: any) => { filtros.push((l) => l[c] != null && f(l[c], v)); return q; };
    const executar = () => {
      const linhas = (banco[tabela] ??= []);
      let r: any[];
      if (acao === "insert") {
        r = [valor].flat().map((v) => ({ id: `id${++seq}`, ...PADROES[tabela]?.(), ...structuredClone(v) }));
        if (tabela === "chatbot_processed_messages" && linhas.some((l) => l.message_id === r[0].message_id)) return { data: null, error: { code: "23505" } };
        if (tabela === "chatbot_conversations" && linhas.some((l) => l.instagram_scoped_id === r[0].instagram_scoped_id)) return { data: null, error: { code: "23505" } };
        linhas.push(...r);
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
      upsert: (v: any) => ((acao = "insert"), (valor = v), q),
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
      if (nome === "chatbot_marcar_assinatura_processada") data = true;
      if (nome === "chatbot_confirmar_reserva") {
        const ja = banco.chatbot_reservations.filter((r) => r.data_reserva === p.p_data && (p.p_dia_inteiro || r.periodo === p.p_periodo)).reduce((n, r) => n + r.quantidade_pessoas, 0);
        if (p.p_limite != null && !cabeNoLimite(ja, p.p_pessoas, p.p_limite)) data = { situacao: "lotado", reserva_id: null, ja_reservado: ja };
        else {
          const id = `r${++seq}`;
          banco.chatbot_reservations.push({ id, account_id: p.p_account_id, data_reserva: p.p_data, periodo: p.p_periodo, quantidade_pessoas: p.p_pessoas, instagram_scoped_id: p.p_scoped_id, whatsapp: p.p_whatsapp, confirmado_em: new Date().toISOString() });
          data = { situacao: "ok", reserva_id: id, ja_reservado: ja };
        }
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
const mandar = (e: any) => processarEventoDeMensagem(clienteFalso, e);
const envelhecer = (tabela: string, campo: string, minutos: number) =>
  banco[tabela].forEach((l) => (l[campo] = new Date(new Date(l[campo]).getTime() - minutos * 60_000).toISOString()));
const DATA = "2099-01-10";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout"], shouldAdvanceTime: true, advanceTimeDelta: 400 });
  vi.setSystemTime(new Date("2026-12-23T15:00:00Z")); // 12h em São Paulo
  enviadas.length = 0;
  pushDaEspera.mockClear();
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
    await reprocessarEventosPendentes(clienteFalso);
    await reprocessarEventosPendentes(clienteFalso);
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
    await reprocessarEventosPendentes(clienteFalso);
    expect(enviadas).toEqual([]);
    expect(banco.chatbot_eventos_direct).toHaveLength(0);
    expect(ultimo().status).toBe("erro");
  });
  it("áudio que falha 3 vezes: pede pra escrever e para", async () => {
    gemini = () => null;
    await mandar(audio());
    for (let i = 0; i < 4; i++) { envelhecer("chatbot_eventos_direct", "atualizado_em", 3); await reprocessarEventosPendentes(clienteFalso); }
    expect(enviadas).toEqual(["Não consegui entender o seu áudio por aqui. Pode me escrever, por favor?"]);
  });
  it("a mesma mensagem entregue duas vezes é atendida uma vez", async () => {
    const e = evento({ text: "oi" });
    await mandar(e); await mandar(e);
    expect(enviadas).toHaveLength(1);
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
    expect(enviadas.at(-1)).toMatch(/lista de espera: 4 pessoa\(s\), dia 10\/01\/2099, jantar/);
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
  it("link público: lotou → lista de espera → abre vaga → equipe chama; reservar encerra a espera", async () => {
    banco.chatbot_accounts[0].slug = "casa";
    lotar();
    const chamar = async (rota: any, corpo: any) =>
      (await rota(new Request("http://x", { method: "POST", body: JSON.stringify({ nome: "Bia Lima", whatsapp: "(15) 99999-8888", data: DATA, periodo: "jantar", pessoas: 4, ...corpo }) }), { params: Promise.resolve({ slug: "casa" }) })).json();
    expect(await chamar(disponibilidade, {})).toMatchObject({ permitido: false, listaDeEspera: true });
    expect(await chamar(disponibilidade, { pessoas: 20 })).toMatchObject({ permitido: false, listaDeEspera: false });
    expect(await chamar(reservarPeloLink, {})).toMatchObject({ ok: false, listaDeEspera: true });
    expect(await chamar(reservarPeloLink, { espera: true })).toMatchObject({ ok: true, espera: true });
    await chamar(reservarPeloLink, { espera: true, whatsapp: "5515999998888" });
    expect(banco.chatbot_lista_espera).toHaveLength(1);
    expect(banco.chatbot_reservations).toHaveLength(1);
    banco.chatbot_reservations = [];
    expect(await chamar(reservarPeloLink, { espera: true })).toMatchObject({ ok: false, temVaga: true });
    expect(await avisarListaDeEspera(clienteFalso)).toEqual({ avisados: 0, paraEquipe: 1 });
    expect(await chamar(reservarPeloLink, {})).toMatchObject({ ok: true });
    expect(banco.chatbot_lista_espera[0].status).toBe("atendida");
    expect(enviadas).toEqual([]);
  });
  it("entende sim e não da oferta sem confundir outra frase", () => {
    expect(interpretarRespostaDaEspera("Sim!")).toBe(true);
    expect(interpretarRespostaDaEspera("não obrigada")).toBe(false);
    expect(interpretarRespostaDaEspera("pode ser amanhã?")).toBeNull();
  });
});
