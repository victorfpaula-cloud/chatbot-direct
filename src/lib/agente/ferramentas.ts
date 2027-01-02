import { buscarFranquias, contaComoFranquia, foraDoHorario, lerPeriodo, montarPainel, resumirPainel, taxaDeResposta, tempoMedio } from "@/lib/franquia";
import { salvarUnidades } from "@/lib/franquiaEdicao";
import { CAMPOS_DA_BASE, limparFicha } from "@/lib/baseDoBot";
import { COLUNAS_DO_CADASTRO, criarCadastro, linkDoCadastro, type Cadastro } from "@/lib/cadastros";
import { aprovarRespostas, linkDasDuvidas, prepararPerguntas, situacaoDasDuvidas } from "@/lib/duvidasDoDono";
import { buscarDuvidasAbertas, dispensarDuvida, ensinarResposta } from "@/lib/duvidasDoBot";
import type { criarClienteAdmin } from "@/lib/supabase/admin";
import { gerarHashDeSenha } from "@/lib/funcionarios";
import {
  ajustarTotalAcumulado, agoraEmSaoPaulo, buscarConfig, diaDaSemanaFechado, estaBloqueada, limiteMaximoDoPeriodo,
  paraISO, periodosHabilitadosDaConta, sincronizarComPlanilha, somaPessoasReservadas,
} from "@/lib/reservas";
import { carregarCardapioDaConta } from "@/lib/cardapio";
import { executarAcaoCardapio } from "@/lib/cardapioAcoes";
import { montarRelatorio } from "@/lib/relatorioSemanal";
import { enviarRelatorioPorEmail } from "@/lib/email";
import { gerarPdfDaConta } from "@/lib/pdf/gerar";
import { ultimosDiasEmSaoPauloISO } from "@/lib/datas";
import { normalizarSlug } from "@/lib/slug";
import { notificarNovaReserva } from "@/lib/notificacoesAdmin";
import { STATUS_ATIVOS_DA_ESPERA } from "@/lib/listaDeEspera";

type Admin = ReturnType<typeof criarClienteAdmin>;
type Args = Record<string, any>;

export type Ferramenta = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  /** true = muda dados; só aparece/roda com chave de escopo "total". */
  escrita: boolean;
  executar: (admin: Admin, args: Args) => Promise<unknown>;
};

// NUNCA exposto aqui: excluir conta (/api/contas/excluir) e o access_token da Meta
// (chatbot_accounts.access_token). Pedido do Victor: acesso total ao Muse, exceto excluir conta.
const COLUNAS_PUBLICAS_DA_CONTA =
  "id, instagram_user_id, page_id, page_name, instagram_username, active, created_at, updated_at, slug, tipo_negocio, shoppinghub";

// Campos de chatbot_account_settings que o Muse pode alterar (tipo esperado). Fora disso (ids,
// carimbos de "último envio/sincronização/erro") ninguém mexe por aqui.
const T = { texto: "string", bool: "boolean", int: "number", json: "object" } as const;
const CAMPOS_EDITAVEIS: Record<string, keyof typeof T> = {
  base_ficha: "json", base_conhecimento: "texto", tom_de_voz: "texto", guardrails: "texto",
  cardapio_receitas_habilitado: "bool", cardapio_receitas_texto: "texto", midia_direct_habilitada: "bool",
  reserva_recuperacao_habilitada: "bool", reserva_lista_espera_habilitada: "bool",
  palavra_chave_reserva: "texto", palavra_chave_alterar_reserva: "texto", reserva_habilitada: "bool",
  reserva_regras_texto: "texto", google_sheet_id: "texto", reserva_modo: "texto", reserva_horarios: "json",
  reserva_limite_normal: "int", reserva_limite_maximo: "int", reserva_limite_maximo_jantar: "int",
  reserva_cutoff_horario: "texto", alteracao_cutoff_horario: "texto",
  reserva_pausa_ativa: "bool", reserva_pausa_data: "texto", reserva_pausa_mensagem: "texto",
  reserva_mensagem_limite_maximo: "texto", reserva_msg_inicial: "texto", reserva_msg_pergunta_data: "texto",
  reserva_msg_pergunta_periodo: "texto", reserva_msg_pergunta_pessoas: "texto",
  reserva_msg_pergunta_whatsapp: "texto", reserva_msg_confirmada: "texto", reserva_msg_recusada: "texto",
  reserva_datas_bloqueadas: "texto", reserva_dias_fechados: "json",
  reserva_periodo_almoco_habilitado: "bool", reserva_periodo_jantar_habilitado: "bool",
  reserva_offset_historico_reservas: "int", reserva_offset_historico_pessoas: "int",
  reserva_lembrete_habilitado: "bool", reserva_lembrete_horario: "texto", reserva_lembrete_mensagem: "texto",
  reserva_admin_whatsapp: "texto",
  agendamento_habilitado: "bool", palavra_chave_agendamento: "texto", agendamento_intervalo_minutos: "int",
  agendamento_vagas_por_horario: "int", agendamento_horarios: "json", agendamento_datas_bloqueadas: "texto",
  agendamento_regras_texto: "texto", agendamento_msg_inicial: "texto", agendamento_msg_confirmada: "texto",
  agendamento_msg_recusada: "texto", agendamento_pausa_ativa: "bool", agendamento_pausa_mensagem: "texto",
  agendamento_campos_personalizados: "json",
  leads_habilitado: "bool", palavra_chave_lead: "texto", leads_perguntas_ativas: "json", leads_admin_whatsapp: "texto",
  busca_automatica_habilitada: "bool", busca_automatica_url: "texto",
  chatbot_direct_habilitado: "bool", agendador_stories_habilitado: "bool",
  relatorio_email: "texto", relatorio_habilitado: "bool",
};
export const CAMPOS_DE_CONFIGURACAO = Object.keys(CAMPOS_EDITAVEIS);

function erroNaFicha(v: unknown): string | null {
  const chaves = CAMPOS_DA_BASE.map((c) => c.chave);
  if (!v || typeof v !== "object" || Array.isArray(v)) return "base_ficha deve ser um objeto campo → texto.";
  for (const [k, texto] of Object.entries(v)) {
    if (!chaves.includes(k)) return `Campo da base desconhecido: ${k}. Use: ${chaves.join(", ")}.`;
    if (texto !== null && typeof texto !== "string") return `base_ficha.${k} deve ser texto.`;
  }
  return null;
}

/** Valida e normaliza só os campos enviados (atualização PARCIAL: o que não vem fica como está). */
export function validarCampos(campos: unknown): { ok: true; dados: Args } | { ok: false; erro: string } {
  if (!campos || typeof campos !== "object" || Array.isArray(campos)) return { ok: false, erro: "campos deve ser um objeto." };
  const dados: Args = {};
  for (const [k, v] of Object.entries(campos as Args)) {
    const tipo = CAMPOS_EDITAVEIS[k];
    if (!tipo) return { ok: false, erro: `Campo não editável: ${k}` };
    if (k === "base_ficha") {
      const erro = erroNaFicha(v);
      if (erro) return { ok: false, erro };
      dados[k] = v;
      continue;
    }
    if (v === null) { dados[k] = null; continue; }
    if (T[tipo] === "object") {
      if (typeof v !== "object") return { ok: false, erro: `${k} deve ser lista/objeto JSON.` };
    } else if (typeof v !== T[tipo]) {
      return { ok: false, erro: `${k} deve ser ${T[tipo] === "string" ? "texto" : T[tipo] === "boolean" ? "verdadeiro/falso" : "número"}.` };
    }
    if (k === "reserva_dias_fechados" && !(Array.isArray(v) && v.every((d) => Number.isInteger(d) && d >= 0 && d <= 6))) {
      return { ok: false, erro: "reserva_dias_fechados deve ser uma lista de números de 0 (domingo) a 6 (sábado)." };
    }
    dados[k] = v;
  }
  if (Object.keys(dados).length === 0) return { ok: false, erro: "Nenhum campo informado." };
  return { ok: true, dados };
}

const uuid = { type: "string", description: "ID da conta (use listar_contas)." };
const limite = (padrao: number) => ({ type: "number", description: `Máximo de linhas (padrão ${padrao}, até 500).` });
const lim = (v: unknown, padrao: number) => Math.min(Math.max(Number(v) || padrao, 1), 500);
const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: "object", properties, required });

function ok(r: { error: { message: string } | null; data?: unknown }) {
  if (r.error) throw new Error(r.error.message);
  return r.data;
}

async function logDeReserva(admin: Admin, reserva: Args, acao: string, detalhe: string) {
  await admin.from("chatbot_reservas_log").insert({
    account_id: reserva.account_id, reserva_id: reserva.id, cliente_nome: reserva.cliente_nome,
    autor: "Muse (agente)", acao, detalhe,
  });
}

async function buscarReserva(admin: Admin, id: string) {
  const { data } = await admin.from("chatbot_reservations")
    .select("id, account_id, cliente_nome, data_reserva, periodo, quantidade_pessoas, whatsapp, presenca_confirmada")
    .eq("id", id).maybeSingle();
  if (!data) throw new Error("Reserva não encontrada.");
  return data;
}

const dataISO = (v: unknown, nome: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(v))) throw new Error(`${nome} deve ser AAAA-MM-DD.`);
  return String(v);
};
const periodoDoRelatorio = (v: unknown) => ([7, 15, 30].includes(Number(v)) ? Number(v) : 30);

/** Ações do módulo Cardápio aceitas em acao_cardapio (as mesmas do painel). */
export const ACOES_DO_CARDAPIO: Record<string, string> = {
  habilitar: "habilitar (1 ou 0)",
  conta_salvar: "nome_exibicao, tagline, cor_destaque (#RRGGBB) — envie os três, sobrescreve todos",
  categoria_criar: "nome, descricao, layout (lista, lista_elegante, duas_colunas, grade)",
  categoria_excluir: "categoria_id (apaga também os produtos dela)",
  categoria_layout: "categoria_id, layout",
  categoria_dropdown: "categoria_id, dropdown (1 ou 0)",
  produto_criar: "categoria_id, nome, descricao, preco (ex: 48,90), foto_url (https), tags (lista)",
  produto_disponivel: "produto_id, disponivel (1 ou 0)",
  produto_excluir: "produto_id",
  destaque_criar: "produto_id, tipo (promo ou destaque), prazo (1d, 2d, 7d, 30d), preco_promocional",
  destaque_remover: "destaque_id",
  adicional_grupo_salvar: "nome, escopo (categoria ou produtos), categoria_id ou produto_ids (lista), grupo_id (só para editar)",
  adicional_grupo_excluir: "grupo_id",
  adicional_item_criar: "grupo_id, nome, preco",
  adicional_item_disponivel: "adicional_id, disponivel (1 ou 0)",
  adicional_item_excluir: "adicional_id",
  senha_dono: "senha (6+ caracteres)",
};

export function paraFormData(dados: Args): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(dados ?? {})) {
    if (v === null || v === undefined) continue;
    for (const item of Array.isArray(v) ? v : [v]) f.append(k, typeof item === "boolean" ? (item ? "1" : "0") : String(item));
  }
  return f;
}

export const FERRAMENTAS: Ferramenta[] = [
  // ---------- leitura ----------
  { name: "listar_contas", escrita: false, description: "Lista todas as contas (restaurantes/negócios) do Chatbot Direct, com status ativo/pausado.",
    inputSchema: obj({}),
    executar: async (a) => ok(await a.from("chatbot_accounts").select(COLUNAS_PUBLICAS_DA_CONTA).order("created_at")) },
  { name: "ver_conta", escrita: false, description: "Dados de uma conta + todas as configurações (Gemini, reserva, agendamento, leads, busca, relatório).",
    inputSchema: obj({ account_id: uuid }, ["account_id"]),
    executar: async (a, p) => {
      const conta = ok(await a.from("chatbot_accounts").select(COLUNAS_PUBLICAS_DA_CONTA).eq("id", p.account_id).maybeSingle());
      const config = ok(await a.from("chatbot_account_settings").select("*").eq("account_id", p.account_id).maybeSingle());
      return { conta, configuracoes: config };
    } },
  { name: "listar_reservas", escrita: false, description: "Reservas (de uma conta ou de todas) num intervalo de datas (AAAA-MM-DD).",
    inputSchema: obj({ account_id: uuid, de: { type: "string" }, ate: { type: "string" }, limite: limite(200) }),
    executar: async (a, p) => {
      let q = a.from("chatbot_reservations").select("id, account_id, data_reserva, periodo, quantidade_pessoas, cliente_nome, cliente_instagram_username, whatsapp, presenca_confirmada, confirmado_em")
        .order("data_reserva", { ascending: false }).limit(lim(p.limite, 200));
      if (p.account_id) q = q.eq("account_id", p.account_id);
      if (p.de) q = q.gte("data_reserva", p.de);
      if (p.ate) q = q.lte("data_reserva", p.ate);
      return ok(await q);
    } },
  { name: "listar_atendimentos", escrita: false, description: "Últimos atendimentos do bot no Direct (mensagem recebida, resposta, status). Desde 25/12/2026 as reservas mostram o que o bot escreveu de verdade. Conversas de reserva ficam 1 ano; as outras, 30 dias.",
    inputSchema: obj({ account_id: uuid, limite: limite(50) }),
    executar: async (a, p) => {
      let q = a.from("chatbot_atendimentos").select("id, account_id, cliente_nome, cliente_username, mensagem_recebida, tipo_resposta, resposta_enviada, status, erro_detalhe, criado_em")
        .order("criado_em", { ascending: false }).limit(lim(p.limite, 50));
      if (p.account_id) q = q.eq("account_id", p.account_id);
      return ok(await q);
    } },
  { name: "listar_palavras_chave", escrita: false, description: "Palavras-chave (respostas automáticas) de uma conta.",
    inputSchema: obj({ account_id: uuid }, ["account_id"]),
    executar: async (a, p) => ok(await a.from("chatbot_keywords").select("*").eq("account_id", p.account_id).order("created_at")) },
  { name: "listar_ignorados", escrita: false, description: "Perfis que o bot ignora numa conta.",
    inputSchema: obj({ account_id: uuid }, ["account_id"]),
    executar: async (a, p) => ok(await a.from("chatbot_ignorados").select("*").eq("account_id", p.account_id)) },
  { name: "listar_funcionarios", escrita: false, description: "Logins de funcionário de uma conta (só o usuário; senha nunca é exposta).",
    inputSchema: obj({ account_id: uuid }, ["account_id"]),
    executar: async (a, p) => ok(await a.from("chatbot_funcionarios").select("id, account_id, usuario, created_at").eq("account_id", p.account_id)) },
  { name: "listar_leads", escrita: false, description: "Leads captados pelo bot.",
    inputSchema: obj({ account_id: uuid, limite: limite(100) }),
    executar: async (a, p) => {
      let q = a.from("chatbot_leads").select("*").order("criado_em", { ascending: false }).limit(lim(p.limite, 100));
      if (p.account_id) q = q.eq("account_id", p.account_id);
      return ok(await q);
    } },
  { name: "historico_de_reservas", escrita: false, description: "Log de alterações de reservas (quem criou/editou/excluiu).",
    inputSchema: obj({ account_id: uuid, limite: limite(100) }),
    executar: async (a, p) => {
      let q = a.from("chatbot_reservas_log").select("*").order("criado_em", { ascending: false }).limit(lim(p.limite, 100));
      if (p.account_id) q = q.eq("account_id", p.account_id);
      return ok(await q);
    } },

  { name: "resumo_geral", escrita: false, description: "Visão rápida de todas as contas: ativa/pausada, serviços ligados, dias e datas fechados, atendimentos, erros e mensagens sem resposta nas últimas 24h, reservas de hoje. Bom ponto de partida para achar problemas.",
    inputSchema: obj({}),
    executar: async (a) => {
      const hoje = paraISO(agoraEmSaoPaulo());
      const desde = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      const contas = ok(await a.from("chatbot_accounts").select("id, page_name, instagram_username, active").order("created_at")) as Args[];
      return Promise.all(contas.map(async (c) => {
        const contar = (filtro: (q: any) => any) => filtro(a.from("chatbot_atendimentos").select("id", { count: "exact", head: true }).eq("account_id", c.id).gte("criado_em", desde));
        const [cfg, total, erros, semResposta, reservas] = await Promise.all([
          a.from("chatbot_account_settings").select("chatbot_direct_habilitado, reserva_habilitada, reserva_pausa_ativa, agendamento_habilitado, leads_habilitado, reserva_modo, reserva_dias_fechados, reserva_datas_bloqueadas").eq("account_id", c.id).maybeSingle(),
          contar((q) => q), contar((q) => q.eq("status", "erro")), contar((q) => q.eq("status", "sem_resposta")),
          a.from("chatbot_reservations").select("quantidade_pessoas").eq("account_id", c.id).eq("data_reserva", hoje),
        ]);
        const falha = [cfg, total, erros, semResposta, reservas].find((r) => r.error);
        if (falha) throw new Error(falha.error.message);
        const linhas = (reservas.data ?? []) as Args[];
        return { ...c, configuracoes: cfg.data, ultimas_24h: { atendimentos: total.count, erros: erros.count, sem_resposta: semResposta.count },
          reservas_hoje: { quantidade: linhas.length, pessoas: linhas.reduce((n, r) => n + (r.quantidade_pessoas ?? 0), 0) } };
      }));
    } },
  { name: "ver_vagas", escrita: false, description: "Lotação de uma data: pessoas já reservadas, limite e vagas, e se o dia está fechado. Use antes de criar ou mudar uma reserva.",
    inputSchema: obj({ account_id: uuid, data: { type: "string", description: "AAAA-MM-DD" } }, ["account_id", "data"]),
    executar: async (a, p) => {
      const data = dataISO(p.data, "data");
      const { data: config, error } = await buscarConfig(a, p.account_id);
      if (error) throw new Error(error.message);
      if (!config) throw new Error("Conta sem configurações.");
      const livre = config.reserva_modo === "horario";
      const semana = new Date(`${data}T12:00:00Z`).getUTCDay();
      const janelas = Array.isArray(config.reserva_horarios) ? (config.reserva_horarios as Args[]) : [];
      const fechado = estaBloqueada(data, config.reserva_datas_bloqueadas) ||
        (livre ? !janelas.some((h) => h.dia === semana && h.ativo) : diaDaSemanaFechado(config.reserva_dias_fechados, data));
      const periodos: (string | null)[] = livre ? [null] : periodosHabilitadosDaConta(config);
      const lotacao = await Promise.all(periodos.map(async (periodo) => {
        const reservadas = await somaPessoasReservadas(a, p.account_id, data, periodo);
        const maximo = limiteMaximoDoPeriodo(config, periodo ?? undefined) ?? null;
        return { periodo: periodo ?? "dia inteiro", reservadas, limite: maximo, vagas: maximo === null ? null : Math.max(0, maximo - reservadas) };
      }));
      return { data, fechado, reservas_ligadas: Boolean(config.reserva_habilitada), reservas_em_pausa: Boolean(config.reserva_pausa_ativa), lotacao };
    } },
  { name: "ver_relatorio", escrita: false, description: "Atendimentos da conta, um por pessoa e dia, com totais, dos últimos 7, 15 ou 30 dias.",
    inputSchema: obj({ account_id: uuid, dias: { type: "number", enum: [7, 15, 30] } }, ["account_id"]),
    executar: async (a, p) => montarRelatorio(a, p.account_id, ultimosDiasEmSaoPauloISO(periodoDoRelatorio(p.dias))) },
  { name: "ver_resumo_mensal", escrita: false, description: "Números de cada mês de uma conta, que ficam guardados mesmo depois que as conversas saem: pessoas diferentes, mensagens, erros, o que foi respondido por IA, reserva ou palavra-chave, e reservas confirmadas. Começa em 24/11/2026; o mês atual vai até ontem.",
    inputSchema: obj({ account_id: uuid }, ["account_id"]),
    executar: async (a, p) => ok(await a.from("chatbot_resumo_mensal").select("*").eq("account_id", p.account_id).order("mes", { ascending: false })) },
  { name: "ver_cardapio", escrita: false, description: "Cardápio digital completo da conta: categorias, produtos, destaques e adicionais, com os ids usados em acao_cardapio.",
    inputSchema: obj({ account_id: uuid }, ["account_id"]),
    executar: async (_a, p) => {
      const cardapio = await carregarCardapioDaConta(p.account_id);
      // O hash da senha do dono nunca sai daqui.
      return JSON.parse(JSON.stringify(cardapio, (k, v) => (/senha/i.test(k) ? undefined : v)));
    } },
  { name: "listar_conversas_pausadas", escrita: false, description: "Conversas do Direct em que um humano assumiu. A pausa vale 24h a partir de pausado_em; depois o bot volta sozinho.",
    inputSchema: obj({ account_id: uuid, limite: limite(100) }),
    executar: async (a, p) => {
      let q = a.from("chatbot_direct_pausas").select("account_id, cliente_instagram_scoped_id, pausado_em")
        .gte("pausado_em", new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()).order("pausado_em", { ascending: false }).limit(lim(p.limite, 100));
      if (p.account_id) q = q.eq("account_id", p.account_id);
      return ok(await q);
    } },
  { name: "listar_agendamentos", escrita: false, description: "Agendamentos com hora marcada (módulo Agendamento), por intervalo de datas (AAAA-MM-DD).",
    inputSchema: obj({ account_id: uuid, de: { type: "string" }, ate: { type: "string" }, limite: limite(200) }),
    executar: async (a, p) => {
      let q = a.from("chatbot_agendamentos").select("*").order("data_agendamento", { ascending: false }).limit(lim(p.limite, 200));
      if (p.account_id) q = q.eq("account_id", p.account_id);
      if (p.de) q = q.gte("data_agendamento", p.de);
      if (p.ate) q = q.lte("data_agendamento", p.ate);
      return ok(await q);
    } },
  { name: "ver_lista_espera", escrita: false, description: "Quem espera vaga em dia lotado, de hoje em diante. status: aguardando, avisado (vaga oferecida no Direct) ou equipe (abriu vaga, mas alguém precisa chamar no WhatsApp).",
    inputSchema: obj({ account_id: uuid, limite: limite(100) }),
    executar: async (a, p) => {
      let q = a.from("chatbot_lista_espera").select("*").in("status", STATUS_ATIVOS_DA_ESPERA).gte("data_reserva", paraISO(agoraEmSaoPaulo()))
        .order("data_reserva", { ascending: true }).order("criado_em", { ascending: true }).limit(lim(p.limite, 100));
      if (p.account_id) q = q.eq("account_id", p.account_id);
      return ok(await q);
    } },
  { name: "ver_reservas_recuperadas", escrita: false, description: "Lembretes enviados a quem parou no meio da reserva e quantas dessas pessoas reservaram em até 24h, nos últimos 7, 15 ou 30 dias.",
    inputSchema: obj({ account_id: uuid, dias: { type: "number", enum: [7, 15, 30] } }, ["account_id"]),
    executar: async (a, p) => {
      const desde = new Date(Date.now() - (Number(p.dias) || 30) * 24 * 60 * 60 * 1000).toISOString();
      const [lembretes, reservas] = await Promise.all([
        a.from("chatbot_lembretes_reserva").select("instagram_scoped_id, etapa, enviado_em").eq("account_id", p.account_id).gte("enviado_em", desde),
        a.from("chatbot_reservations").select("instagram_scoped_id, confirmado_em").eq("account_id", p.account_id).gte("confirmado_em", desde),
      ]);
      const feitas = ok(reservas) as Args[];
      const enviados = ok(lembretes) as Args[];
      const recuperadas = enviados.filter((l) => feitas.some((r) => {
        const espera = new Date(r.confirmado_em).getTime() - new Date(l.enviado_em).getTime();
        return r.instagram_scoped_id === l.instagram_scoped_id && espera >= 0 && espera < 24 * 60 * 60 * 1000;
      }));
      return { lembretes_enviados: enviados.length, reservaram_depois: recuperadas.length };
    } },
  { name: "ver_mensagens_na_fila", escrita: false, description: "Mensagens do Direct que falharam. O sistema tenta até 3 vezes sozinho; as que têm tentativas = 3 ficaram sem resposta automática.",
    inputSchema: obj({ account_id: uuid, limite: limite(50) }),
    executar: async (a, p) => {
      let q = a.from("chatbot_eventos_direct").select("message_id, account_id, cliente_id, texto_extraido, tentativas, ultimo_erro, criado_em")
        .lt("atualizado_em", new Date(Date.now() - 90_000).toISOString()).order("criado_em", { ascending: false }).limit(lim(p.limite, 50));
      if (p.account_id) q = q.eq("account_id", p.account_id);
      return ok(await q);
    } },
  { name: "listar_reservas_excluidas", escrita: false, description: "Reservas excluídas, guardadas no arquivo. Podem voltar com restaurar_reserva.",
    inputSchema: obj({ account_id: uuid, limite: limite(100) }),
    executar: async (a, p) => {
      let q = a.from("chatbot_reservas_arquivo").select("id, account_id, dados, arquivado_em").order("arquivado_em", { ascending: false }).limit(lim(p.limite, 100));
      if (p.account_id) q = q.eq("account_id", p.account_id);
      return ok(await q);
    } },

  { name: "listar_duvidas", escrita: false, description: "Perguntas de clientes (últimos 30 dias) que o bot não soube responder e ninguém ensinou ainda.",
    inputSchema: obj({ account_id: uuid }, ["account_id"]),
    executar: async (a, p) => buscarDuvidasAbertas(a, String(p.account_id)) },
  { name: "ver_duvidas_do_dono", escrita: false, description: "Perguntas que estão com o dono (esperando), as que ele já respondeu com a revisão pronta (para_aprovar) e o link dele.",
    inputSchema: obj({ account_id: uuid }, ["account_id"]),
    executar: async (a, p) => {
      const s = await situacaoDasDuvidas(a, String(p.account_id));
      return { esperando: s.esperando, para_aprovar: s.paraAprovar, link: s.token ? linkDasDuvidas(s.token) : null, ainda_nao_enviadas: s.abertas.length };
    } },
  { name: "listar_franquias", escrita: false, description: "Franquias (marcas com várias unidades) e as contas de cada uma.",
    inputSchema: obj({}),
    executar: async (a) => buscarFranquias(a) },
  { name: "ver_painel_franquia", escrita: false, description: "Números da franquia ou de uma unidade: mensagens, pessoas, respondidas, tempo de resposta, assuntos mais perguntados, horários, reservas e comparação entre unidades. Em leituras vêm as análises já escritas; em analise, produtos e temas citados, quem voltou, dia da semana por hora e velocidade. periodo: hoje, 7, 30, 3m ou 12m.",
    inputSchema: obj({ franquia_id: { type: "string", description: "ID da franquia (use listar_franquias)." }, unidade_id: uuid, periodo: { type: "string", enum: ["hoje", "7", "30", "3m", "12m"] } }, ["franquia_id"]),
    executar: async (a, p) => {
      const [f] = await buscarFranquias(a, String(p.franquia_id));
      if (!f) throw new Error("franquia não encontrada.");
      if (f.unidades.length === 0) throw new Error("essa franquia ainda não tem unidades.");
      if (p.unidade_id && !f.unidades.some((u) => u.id === p.unidade_id)) throw new Error("essa unidade não é desta franquia.");
      const painel = await montarPainel(a, f, lerPeriodo(p.periodo ? String(p.periodo) : undefined), p.unidade_id ? String(p.unidade_id) : undefined);
      return { resumo: resumirPainel(painel), taxa_de_resposta_pct: taxaDeResposta(painel.total), fora_do_horario_pct: foraDoHorario(painel.total), tempo_medio_segundos: tempoMedio(painel.total), ...painel };
    } },
  { name: "ver_painel_conta", escrita: false, description: "Os mesmos números do painel, para uma conta só (de franquia ou não): mensagens, pessoas, respondidas, tempo de resposta, assuntos mais perguntados, horários, reservas, análises já escritas (leituras), produtos e temas citados, quem voltou e velocidade (analise). periodo: hoje, 7, 30, 3m ou 12m.",
    inputSchema: obj({ account_id: uuid, periodo: { type: "string", enum: ["hoje", "7", "30", "3m", "12m"] } }, ["account_id"]),
    executar: async (a, p) => {
      const f = await contaComoFranquia(a, String(p.account_id));
      if (!f) throw new Error("conta não encontrada.");
      const { porUnidade: _, ...painel } = await montarPainel(a, f, lerPeriodo(p.periodo ? String(p.periodo) : undefined));
      return { conta: f.nome, resumo: resumirPainel({ ...painel, porUnidade: [] }), taxa_de_resposta_pct: taxaDeResposta(painel.total), fora_do_horario_pct: foraDoHorario(painel.total), tempo_medio_segundos: tempoMedio(painel.total), ...painel };
    } },
  { name: "listar_cadastros", escrita: false, description: "Clientes novos: link que o dono preenche, situação e o que ele já respondeu.",
    inputSchema: obj({}),
    executar: async (a) => ((ok(await a.from("chatbot_cadastros").select(COLUNAS_DO_CADASTRO).order("criado_em", { ascending: false }).limit(50)) ?? []) as Cadastro[])
      .map(({ token, ...c }) => ({ ...c, link: linkDoCadastro(token) })) },

  // ---------- escrita ----------
  { name: "ensinar_resposta", escrita: true, description: "Ensina ao bot a resposta de uma pergunta (entra em base_ficha.duvidas e vale na hora). ids: os de listar_duvidas, para tirar da lista. Não ponha dados de cliente na pergunta e nunca invente a resposta: confirme com o administrador.",
    inputSchema: obj({ account_id: uuid, pergunta: { type: "string" }, resposta: { type: "string" }, ids: { type: "array", items: { type: "string" } } }, ["account_id", "pergunta", "resposta"]),
    executar: async (a, p) => {
      await ensinarResposta(a, String(p.account_id), String(p.pergunta ?? ""), String(p.resposta ?? ""));
      if (Array.isArray(p.ids) && p.ids.length) await dispensarDuvida(a, String(p.account_id), p.ids.map(String));
      return { ensinado: true };
    } },
  { name: "preparar_duvidas_para_o_dono", escrita: true, description: "Junta as dúvidas em aberto em perguntas limpas, sem dados de cliente, e devolve o link que o dono usa para responder.",
    inputSchema: obj({ account_id: uuid }, ["account_id"]),
    executar: async (a, p) => {
      const novas = await prepararPerguntas(a, String(p.account_id));
      const s = await situacaoDasDuvidas(a, String(p.account_id));
      return { novas, perguntas: s.esperando.map((q) => q.pergunta), link: s.token ? linkDasDuvidas(s.token) : null };
    } },
  { name: "aprovar_respostas_do_dono", escrita: true, description: "Coloca na base respostas do dono já revisadas (ids de ver_duvidas_do_dono). Só com o ok do administrador, e nunca as que têm alerta sem ele ler.",
    inputSchema: obj({ account_id: uuid, ids: { type: "array", items: { type: "string" } } }, ["account_id", "ids"]),
    executar: async (a, p) => {
      const { paraAprovar } = await situacaoDasDuvidas(a, String(p.account_id));
      const ids = (Array.isArray(p.ids) ? p.ids : []).map(String);
      return { aprovadas: await aprovarRespostas(a, String(p.account_id), paraAprovar.flatMap((q) => ids.includes(q.id) && q.revisao ? [{ id: q.id, campo: q.revisao.campo, texto: q.revisao.texto, tirar: true }] : [])) };
    } },
  { name: "salvar_franquia", escrita: true, description: "Cria (sem franquia_id) ou atualiza uma franquia. unidades é a lista COMPLETA de contas do grupo: conta que ficar de fora sai do grupo (a conta em si não muda). Não cria login do franqueador: isso é só no painel.",
    inputSchema: obj({ franquia_id: { type: "string" }, nome: { type: "string" }, unidades: { type: "array", items: obj({ account_id: uuid, apelido: { type: "string" } }, ["account_id"]) } }, ["nome", "unidades"]),
    executar: async (a, p) => {
      const nome = String(p.nome ?? "").trim().slice(0, 80);
      if (!nome || !Array.isArray(p.unidades)) throw new Error("informe nome e unidades.");
      const f = ok(p.franquia_id
        ? await a.from("chatbot_franquias").update({ nome }).eq("id", p.franquia_id).select("id").maybeSingle()
        : await a.from("chatbot_franquias").insert({ nome }).select("id").single()) as { id: string } | null;
      if (!f) throw new Error("franquia não encontrada.");
      await salvarUnidades(a, f.id, (p.unidades as { account_id: string; apelido?: string }[]).map((u) => ({ conta: String(u.account_id), apelido: String(u.apelido ?? "").trim().slice(0, 40) })));
      return (await buscarFranquias(a, f.id))[0];
    } },
  { name: "criar_link_cadastro", escrita: true, description: "Cria o link que o dono de um lugar preenche pelo celular (vale 30 dias). Com account_id, as respostas são para uma conta que já existe. Nada vai para o bot antes de o administrador conferir em Contas > Novo cliente.",
    inputSchema: obj({ nome: { type: "string" }, account_id: uuid }, ["nome"]),
    executar: async (a, p) => {
      if (!String(p.nome ?? "").trim()) throw new Error("nome vazio.");
      const c = await criarCadastro(a, String(p.nome), p.account_id ? String(p.account_id) : null);
      return { id: c.id, link: linkDoCadastro(c.token), expira_em: c.expira_em };
    } },
  { name: "pausar_conta", escrita: true, description: "Pausa o bot da conta inteira (silêncio total no Direct).",
    inputSchema: obj({ account_id: uuid }, ["account_id"]),
    executar: async (a, p) => { ok(await a.from("chatbot_accounts").update({ active: false, updated_at: new Date().toISOString() }).eq("id", p.account_id)); return { active: false }; } },
  { name: "reativar_conta", escrita: true, description: "Reativa o bot da conta.",
    inputSchema: obj({ account_id: uuid }, ["account_id"]),
    executar: async (a, p) => { ok(await a.from("chatbot_accounts").update({ active: true, updated_at: new Date().toISOString() }).eq("id", p.account_id)); return { active: true }; } },
  { name: "atualizar_configuracoes", escrita: true,
    description: `Altera configurações da conta de forma PARCIAL (só os campos enviados; o resto fica intacto). Campos aceitos: ${CAMPOS_DE_CONFIGURACAO.join(", ")}. Horários no formato HH:MM; listas/objetos como JSON. base_ficha: a base do bot em campos (${CAMPOS_DA_BASE.map((c) => `${c.chave}: ${c.titulo}`).join("; ")}); mande só os campos que mudam, o texto inteiro de cada um, e "" para esvaziar. reserva_dias_fechados: lista de 0 (domingo) a 6 (sábado). reserva_datas_bloqueadas: DD/MM/AAAA separadas por vírgula, a lista completa (sobrescreve); o bot diz que está FECHADO nessas datas, com ou sem Reserva ligada, então não use para dia lotado. A resposta traz valores_anteriores, para desfazer se precisar.`,
    inputSchema: obj({ account_id: uuid, campos: { type: "object", description: "Pares campo → novo valor." } }, ["account_id", "campos"]),
    executar: async (a, p) => {
      const v = validarCampos(p.campos);
      if (!v.ok) throw new Error(v.erro);
      const antes = ok(await a.from("chatbot_account_settings").select("*").eq("account_id", p.account_id).maybeSingle()) as Args | null;
      if (v.dados.base_ficha) v.dados.base_ficha = limparFicha({ ...limparFicha(antes?.base_ficha), ...v.dados.base_ficha });
      ok(await a.from("chatbot_account_settings").upsert({ account_id: p.account_id, ...v.dados, updated_at: new Date().toISOString() }, { onConflict: "account_id" }));
      return { atualizados: Object.keys(v.dados), valores_anteriores: Object.fromEntries(Object.keys(v.dados).map((k) => [k, antes?.[k] ?? null])) };
    } },
  { name: "criar_palavra_chave", escrita: true, description: "Cria palavra-chave com até 5 mensagens de resposta.",
    inputSchema: obj({ account_id: uuid, palavra_chave: { type: "string" }, mensagens: { type: "array", items: { type: "string" } }, pausa_entre_mensagens_ms: { type: "number" } }, ["account_id", "palavra_chave", "mensagens"]),
    executar: async (a, p) => {
      if (!String(p.palavra_chave ?? "").trim()) throw new Error("palavra_chave vazia.");
      const mensagens = (Array.isArray(p.mensagens) ? p.mensagens : []).map((m: unknown) => String(m).trim()).filter(Boolean).slice(0, 5);
      return ok(await a.from("chatbot_keywords").insert({ account_id: p.account_id, palavra_chave: String(p.palavra_chave).trim(), mensagens, pausa_entre_mensagens_ms: Number(p.pausa_entre_mensagens_ms) || 0, ativo: true }).select().single());
    } },
  { name: "editar_palavra_chave", escrita: true, description: "Edita palavra-chave (palavra_chave, mensagens, pausa_entre_mensagens_ms, ativo).",
    inputSchema: obj({ id: { type: "string" }, palavra_chave: { type: "string" }, mensagens: { type: "array", items: { type: "string" } }, pausa_entre_mensagens_ms: { type: "number" }, ativo: { type: "boolean" } }, ["id"]),
    executar: async (a, p) => {
      const d: Args = {};
      if (typeof p.palavra_chave === "string" && p.palavra_chave.trim()) d.palavra_chave = p.palavra_chave.trim();
      if (Array.isArray(p.mensagens)) d.mensagens = p.mensagens.map((m: unknown) => String(m).trim()).filter(Boolean).slice(0, 5);
      if (typeof p.pausa_entre_mensagens_ms === "number") d.pausa_entre_mensagens_ms = p.pausa_entre_mensagens_ms;
      if (typeof p.ativo === "boolean") d.ativo = p.ativo;
      if (!Object.keys(d).length) throw new Error("Nada para alterar.");
      return ok(await a.from("chatbot_keywords").update(d).eq("id", p.id).select().single());
    } },
  { name: "excluir_palavra_chave", escrita: true, description: "Exclui uma palavra-chave.",
    inputSchema: obj({ id: { type: "string" } }, ["id"]),
    executar: async (a, p) => { ok(await a.from("chatbot_keywords").delete().eq("id", p.id)); return { excluida: p.id }; } },
  { name: "criar_reserva", escrita: true, description: "Cria uma reserva manual (sem checar limite de capacidade — decisão do administrador). periodo: almoco, jantar ou horário livre (ex: 20:00).",
    inputSchema: obj({ account_id: uuid, data_reserva: { type: "string", description: "AAAA-MM-DD" }, periodo: { type: "string" }, quantidade_pessoas: { type: "number" }, cliente_nome: { type: "string" }, whatsapp: { type: "string" } }, ["account_id", "data_reserva", "periodo", "quantidade_pessoas", "cliente_nome"]),
    executar: async (a, p) => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(p.data_reserva))) throw new Error("data_reserva deve ser AAAA-MM-DD.");
      const q = Number(p.quantidade_pessoas);
      if (!Number.isInteger(q) || q < 1) throw new Error("quantidade_pessoas inválida.");
      const r = ok(await a.from("chatbot_reservations").insert({
        account_id: p.account_id, data_reserva: p.data_reserva, periodo: String(p.periodo), quantidade_pessoas: q,
        cliente_nome: String(p.cliente_nome).trim(), whatsapp: p.whatsapp ? String(p.whatsapp) : null,
        instagram_scoped_id: `manual:${crypto.randomUUID()}`, confirmado_em: new Date().toISOString(),
      }).select().single()) as Args;
      // Mesmos efeitos de uma reserva feita pelo bot: total acumulado, aviso da equipe e planilha.
      // A reserva já está salva: uma falha aqui não pode virar "erro" (o agente criaria de novo).
      try {
        const dataBR = String(r.data_reserva).split("-").reverse().join("/");
        await ajustarTotalAcumulado(a, r.account_id, 1, q);
        await notificarNovaReserva(a, r.account_id, r.cliente_nome, dataBR);
        const { data: config } = await buscarConfig(a, r.account_id);
        await sincronizarComPlanilha(a, config, r.id, {
          nome: r.cliente_nome, username: null, quantidade_pessoas: q, whatsapp: r.whatsapp, data_reserva_br: dataBR, periodo: r.periodo,
        });
      } catch (erro) {
        console.error("Reserva do agente salva, mas falhou um efeito posterior:", erro);
      }
      await logDeReserva(a, r, "criado", `Reserva criada pelo Muse — ${r.data_reserva}, ${r.periodo}, ${r.quantidade_pessoas} pessoa(s)`);
      return r;
    } },
  { name: "editar_reserva", escrita: true, description: "Edita reserva (cliente_nome, quantidade_pessoas, data_reserva, periodo, whatsapp).",
    inputSchema: obj({ id: { type: "string" }, cliente_nome: { type: "string" }, quantidade_pessoas: { type: "number" }, data_reserva: { type: "string" }, periodo: { type: "string" }, whatsapp: { type: "string" } }, ["id"]),
    executar: async (a, p) => {
      const antes = await buscarReserva(a, p.id);
      const d: Args = {};
      if (typeof p.cliente_nome === "string" && p.cliente_nome.trim()) d.cliente_nome = p.cliente_nome.trim();
      if (p.quantidade_pessoas !== undefined) { const q = Number(p.quantidade_pessoas); if (!Number.isInteger(q) || q < 1) throw new Error("quantidade_pessoas inválida."); d.quantidade_pessoas = q; }
      if (p.data_reserva !== undefined) { if (!/^\d{4}-\d{2}-\d{2}$/.test(String(p.data_reserva))) throw new Error("data_reserva deve ser AAAA-MM-DD."); d.data_reserva = p.data_reserva; }
      if (typeof p.periodo === "string" && p.periodo) d.periodo = p.periodo;
      if (typeof p.whatsapp === "string") d.whatsapp = p.whatsapp;
      if (!Object.keys(d).length) throw new Error("Nada para alterar.");
      const r = ok(await a.from("chatbot_reservations").update(d).eq("id", p.id).select().single()) as Args;
      await logDeReserva(a, antes, "editado", `Editada pelo Muse: ${Object.keys(d).join(", ")}`);
      return r;
    } },
  { name: "alternar_presenca", escrita: true, description: "Alterna 'cliente chegou' (presença confirmada) numa reserva.",
    inputSchema: obj({ id: { type: "string" } }, ["id"]),
    executar: async (a, p) => {
      const r = await buscarReserva(a, p.id);
      ok(await a.from("chatbot_reservations").update({ presenca_confirmada: !r.presenca_confirmada }).eq("id", p.id));
      await logDeReserva(a, r, r.presenca_confirmada ? "presença desfeita" : "presença confirmada", `Presença ${!r.presenca_confirmada ? "confirmada" : "desmarcada"} pelo Muse`);
      return { presenca_confirmada: !r.presenca_confirmada };
    } },
  { name: "excluir_reserva", escrita: true, description: "Exclui uma reserva (uma cópia fica sempre guardada em chatbot_reservas_arquivo).",
    inputSchema: obj({ id: { type: "string" } }, ["id"]),
    executar: async (a, p) => {
      const r = await buscarReserva(a, p.id);
      ok(await a.from("chatbot_reservations").delete().eq("id", p.id));
      await logDeReserva(a, r, "excluido", `Reserva excluída pelo Muse — ${r.data_reserva}, ${r.periodo}, ${r.quantidade_pessoas} pessoa(s)`);
      return { excluida: p.id };
    } },
  { name: "adicionar_ignorado", escrita: true, description: "Faz o bot ignorar um perfil do Instagram.",
    inputSchema: obj({ account_id: uuid, instagram_username: { type: "string" }, nome: { type: "string" } }, ["account_id", "instagram_username"]),
    executar: async (a, p) => ok(await a.from("chatbot_ignorados").insert({ account_id: p.account_id, instagram_username: String(p.instagram_username).replace(/^@/, "").trim(), nome: p.nome ?? null }).select().single()) },
  { name: "remover_ignorado", escrita: true, description: "Remove um perfil da lista de ignorados.",
    inputSchema: obj({ id: { type: "string" } }, ["id"]),
    executar: async (a, p) => { ok(await a.from("chatbot_ignorados").delete().eq("id", p.id)); return { removido: p.id }; } },
  { name: "criar_funcionario", escrita: true, description: "Cria login de funcionário (acesso só às telas de reservas da conta). Senha com 6+ caracteres.",
    inputSchema: obj({ account_id: uuid, usuario: { type: "string" }, senha: { type: "string" } }, ["account_id", "usuario", "senha"]),
    executar: async (a, p) => {
      if (!String(p.usuario ?? "").trim() || String(p.senha ?? "").length < 6) throw new Error("Usuário obrigatório e senha com 6+ caracteres.");
      ok(await a.from("chatbot_funcionarios").insert({ account_id: p.account_id, usuario: String(p.usuario).trim(), senha_hash: gerarHashDeSenha(String(p.senha)) }));
      return { criado: String(p.usuario).trim() };
    } },
  { name: "excluir_funcionario", escrita: true, description: "Exclui um login de funcionário.",
    inputSchema: obj({ id: { type: "string" } }, ["id"]),
    executar: async (a, p) => { ok(await a.from("chatbot_funcionarios").delete().eq("id", p.id)); return { excluido: p.id }; } },
  { name: "retomar_bot_no_cliente", escrita: true, description: "Tira a pausa do bot numa conversa específica do Direct (depois que um humano respondeu).",
    inputSchema: obj({ account_id: uuid, cliente_instagram_scoped_id: { type: "string" } }, ["account_id", "cliente_instagram_scoped_id"]),
    executar: async (a, p) => { ok(await a.from("chatbot_direct_pausas").delete().eq("account_id", p.account_id).eq("cliente_instagram_scoped_id", p.cliente_instagram_scoped_id)); return { retomado: true }; } },
  { name: "pausar_bot_no_cliente", escrita: true, description: "Cala o bot por 24h numa conversa específica do Direct, para um humano atender.",
    inputSchema: obj({ account_id: uuid, cliente_instagram_scoped_id: { type: "string" } }, ["account_id", "cliente_instagram_scoped_id"]),
    executar: async (a, p) => {
      ok(await a.from("chatbot_direct_pausas").upsert({ account_id: p.account_id, cliente_instagram_scoped_id: p.cliente_instagram_scoped_id, pausado_em: new Date().toISOString() }, { onConflict: "account_id,cliente_instagram_scoped_id" }));
      return { pausado_por: "24h" };
    } },
  { name: "remover_da_lista_espera", escrita: true, description: "Tira uma pessoa da lista de espera (id de ver_lista_espera).",
    inputSchema: obj({ id: { type: "string" } }, ["id"]),
    executar: async (a, p) => ok(await a.from("chatbot_lista_espera").update({ status: "removida" }).eq("id", p.id).select().single()) },
  { name: "restaurar_reserva", escrita: true, description: "Traz de volta uma reserva excluída (id de listar_reservas_excluidas).",
    inputSchema: obj({ id: { type: "string" } }, ["id"]),
    executar: async (a, p) => {
      const copia = ok(await a.from("chatbot_reservas_arquivo").select("dados").eq("id", p.id).maybeSingle()) as Args | null;
      if (!copia) throw new Error("Reserva não encontrada no arquivo.");
      // insert (não upsert): se ela já voltou, o banco recusa e nada é sobrescrito.
      const r = ok(await a.from("chatbot_reservations").insert(copia.dados).select().single()) as Args;
      await logDeReserva(a, r, "restaurado", `Reserva restaurada pelo Muse — ${r.data_reserva}, ${r.periodo}, ${r.quantidade_pessoas} pessoa(s)`);
      return r;
    } },
  { name: "trocar_senha_funcionario", escrita: true, description: "Define uma senha nova (6+ caracteres) para um login de funcionário.",
    inputSchema: obj({ id: { type: "string" }, senha: { type: "string" } }, ["id", "senha"]),
    executar: async (a, p) => {
      if (String(p.senha ?? "").length < 6) throw new Error("Senha com 6+ caracteres.");
      const f = ok(await a.from("chatbot_funcionarios").update({ senha_hash: gerarHashDeSenha(String(p.senha)) }).eq("id", p.id).select("usuario").maybeSingle()) as Args | null;
      if (!f) throw new Error("Funcionário não encontrado.");
      return { senha_trocada: f.usuario };
    } },
  { name: "atualizar_link_publico", escrita: true, description: "Link público de reserva (slug, ex: 'unicosushi') e/ou cor de destaque (#RRGGBB) da conta. Trocar o slug faz o link antigo parar de funcionar.",
    inputSchema: obj({ account_id: uuid, slug: { type: "string" }, cor_destaque: { type: "string" } }, ["account_id"]),
    executar: async (a, p) => {
      const d: Args = {};
      if (p.slug !== undefined) { d.slug = normalizarSlug(String(p.slug)); if (!d.slug) throw new Error("slug inválido."); }
      if (p.cor_destaque !== undefined) { if (!/^#[0-9a-fA-F]{6}$/.test(String(p.cor_destaque))) throw new Error("cor_destaque deve ser #RRGGBB."); d.cor_destaque_manual = p.cor_destaque; }
      if (!Object.keys(d).length) throw new Error("Nada para alterar.");
      return ok(await a.from("chatbot_accounts").update(d).eq("id", p.account_id).select("id, slug, cor_destaque_manual").single());
    } },
  { name: "enviar_relatorio", escrita: true, description: "Envia agora, para os e-mails já cadastrados na conta, o relatório de 7 ou 30 dias: um PDF com o painel inteiro (resumo, análises, clientes, assuntos, respostas, mês a mês e quem chamou).",
    inputSchema: obj({ account_id: uuid, dias: { type: "number", enum: [7, 30] } }, ["account_id"]),
    executar: async (a, p) => {
      const config = ok(await a.from("chatbot_account_settings").select("relatorio_email").eq("account_id", p.account_id).maybeSingle()) as Args | null;
      const emails = String(config?.relatorio_email ?? "").split(",").map((v) => v.trim()).filter(Boolean);
      if (!emails.length) throw new Error("Cadastre um e-mail (relatorio_email) antes de enviar.");
      const pronto = await gerarPdfDaConta(a, p.account_id, p.dias === 7 ? "7" : "30");
      if (!pronto) throw new Error("Conta não encontrada.");
      const r = await enviarRelatorioPorEmail(emails, pronto);
      if (!r.sucesso) throw new Error(r.erro ?? "Falha ao enviar o relatório.");
      await a.from("chatbot_account_settings").update({ relatorio_ultimo_envio_em: new Date().toISOString() }).eq("account_id", p.account_id);
      return { enviado_para: emails.length };
    } },
  { name: "acao_cardapio", escrita: true,
    description: `Altera o cardápio digital, com as mesmas regras do painel. Veja os ids em ver_cardapio. Ações e seus dados: ${Object.entries(ACOES_DO_CARDAPIO).map(([k, v]) => `${k}: ${v}`).join("; ")}.`,
    inputSchema: obj({ account_id: uuid, acao: { type: "string", enum: Object.keys(ACOES_DO_CARDAPIO) }, dados: { type: "object" } }, ["account_id", "acao", "dados"]),
    executar: async (_a, p) => {
      if (!Object.hasOwn(ACOES_DO_CARDAPIO, String(p.acao))) throw new Error("Ação desconhecida.");
      await executarAcaoCardapio(p.account_id, p.acao, paraFormData(p.dados));
      return { feito: p.acao };
    } },
];

/** Texto curto dos argumentos pro histórico da tela de agentes — nunca grava senha. */
export function resumirArgumentos(args: unknown): string {
  return (JSON.stringify(args ?? {}, (chave, valor) => (/senha|token|password/i.test(chave) ? "***" : valor)) ?? "").slice(0, 300);
}
