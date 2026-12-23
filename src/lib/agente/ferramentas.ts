import type { criarClienteAdmin } from "@/lib/supabase/admin";
import { gerarHashDeSenha } from "@/lib/funcionarios";
import { ajustarTotalAcumulado, buscarConfig, sincronizarComPlanilha } from "@/lib/reservas";
import { notificarNovaReserva } from "@/lib/notificacoesAdmin";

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
  base_conhecimento: "texto", tom_de_voz: "texto", guardrails: "texto",
  cardapio_receitas_habilitado: "bool", cardapio_receitas_texto: "texto",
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

/** Valida e normaliza só os campos enviados (atualização PARCIAL: o que não vem fica como está). */
export function validarCampos(campos: unknown): { ok: true; dados: Args } | { ok: false; erro: string } {
  if (!campos || typeof campos !== "object" || Array.isArray(campos)) return { ok: false, erro: "campos deve ser um objeto." };
  const dados: Args = {};
  for (const [k, v] of Object.entries(campos as Args)) {
    const tipo = CAMPOS_EDITAVEIS[k];
    if (!tipo) return { ok: false, erro: `Campo não editável: ${k}` };
    if (v === null) { dados[k] = null; continue; }
    if (T[tipo] === "object") {
      if (typeof v !== "object") return { ok: false, erro: `${k} deve ser lista/objeto JSON.` };
    } else if (typeof v !== T[tipo]) {
      return { ok: false, erro: `${k} deve ser ${T[tipo] === "string" ? "texto" : T[tipo] === "boolean" ? "verdadeiro/falso" : "número"}.` };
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
  { name: "listar_atendimentos", escrita: false, description: "Últimos atendimentos do bot no Direct (mensagem recebida, resposta, status).",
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

  // ---------- escrita ----------
  { name: "pausar_conta", escrita: true, description: "Pausa o bot da conta inteira (silêncio total no Direct).",
    inputSchema: obj({ account_id: uuid }, ["account_id"]),
    executar: async (a, p) => { ok(await a.from("chatbot_accounts").update({ active: false, updated_at: new Date().toISOString() }).eq("id", p.account_id)); return { active: false }; } },
  { name: "reativar_conta", escrita: true, description: "Reativa o bot da conta.",
    inputSchema: obj({ account_id: uuid }, ["account_id"]),
    executar: async (a, p) => { ok(await a.from("chatbot_accounts").update({ active: true, updated_at: new Date().toISOString() }).eq("id", p.account_id)); return { active: true }; } },
  { name: "atualizar_configuracoes", escrita: true,
    description: `Altera configurações da conta de forma PARCIAL (só os campos enviados; o resto fica intacto). Campos aceitos: ${CAMPOS_DE_CONFIGURACAO.join(", ")}. Horários no formato HH:MM; listas/objetos como JSON.`,
    inputSchema: obj({ account_id: uuid, campos: { type: "object", description: "Pares campo → novo valor." } }, ["account_id", "campos"]),
    executar: async (a, p) => {
      const v = validarCampos(p.campos);
      if (!v.ok) throw new Error(v.erro);
      ok(await a.from("chatbot_account_settings").upsert({ account_id: p.account_id, ...v.dados, updated_at: new Date().toISOString() }, { onConflict: "account_id" }));
      return { atualizados: Object.keys(v.dados) };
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
];

/** Texto curto dos argumentos pro histórico da tela de agentes — nunca grava senha. */
export function resumirArgumentos(args: unknown): string {
  return (JSON.stringify(args ?? {}, (chave, valor) => (/senha|token|password/i.test(chave) ? "***" : valor)) ?? "").slice(0, 300);
}
