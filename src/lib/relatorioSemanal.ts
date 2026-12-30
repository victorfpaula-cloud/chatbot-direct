import { criarClienteAdmin } from "@/lib/supabase/admin";
import { buscarTudo } from "@/lib/buscarTudo";
import { dataEmSaoPauloISO, limitesDoPeriodoEmSaoPauloISO, somarDiasISO } from "@/lib/datas";

export type ResumoDoDia = { dataISO: string; rotulo: string; total: number };

export type AtendimentoAgrupado = {
  clienteNome: string | null;
  clienteUsername: string | null;
  diaISO: string;
  horarioMensagem: string | null;
  horarioResposta: string;
  totalMensagens: number;
  teveErro: boolean;
};

export type StoriesPorDia = { dataISO: string; total: number };

export type Relatorio = {
  contaId: string;
  contaNome: string;
  inicioISO: string;
  fimISO: string;
  totalDias: number;
  totalAtendimentos: number;
  totalMensagens: number;
  mediaMensagensPorDia: number;
  diaComMaisMensagens: { dataISO: string; total: number } | null;
  totalComErro: number;
  totalRespondidas: number;
  /** Mensagens respondidas que chegaram fora do horário comercial (ver foraDoHorarioComercial). */
  respondidasForaDoHorario: number;
  // Segundos entre a mensagem chegar (mensagem_recebida_em) e a gente responder (criado_em) —
  // média só sobre atendimento respondido de verdade que já tem os dois horários (ver coluna
  // mensagem_recebida_em em chatbot_atendimentos: nasceu nula, só passa a vir preenchida a partir
  // de 16/09 — período que cair todo antes disso dá null aqui, não zero).
  tempoMedioDeRespostaSegundos: number | null;
  mensagensPorDia: ResumoDoDia[];
  atendimentos: AtendimentoAgrupado[];
  reservaHabilitada: boolean;
  totalReservas: number | null;
  totalPessoasReservas: number | null;
  storiesHabilitado: boolean;
  storiesConectado: boolean;
  totalStoriesPublicados: number | null;
  totalStoriesComErro: number | null;
  storiesPorDia: StoriesPorDia[] | null;
};

function rotuloDoDia(dataISO: string): string {
  const [ano, mes, dia] = dataISO.split("-").map((v) => parseInt(v, 10));
  const formatado = new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC", weekday: "short" }).format(
    new Date(Date.UTC(ano, mes - 1, dia, 12))
  );
  // "seg.", "ter." etc — tira o ponto final pra ficar mais limpo no gráfico.
  return formatado.replace(".", "");
}

const DIA_E_HORA = new Intl.DateTimeFormat("en-US", { timeZone: "America/Sao_Paulo", weekday: "short", hour: "2-digit", hourCycle: "h23" });

/** Antes das 9h, depois das 18h, sábado e domingo. */
export function foraDoHorarioComercial(iso: string): boolean {
  const partes = DIA_E_HORA.formatToParts(new Date(iso));
  const valor = (tipo: string) => partes.find((p) => p.type === tipo)?.value ?? "";
  const hora = Number(valor("hour"));
  return ["Sat", "Sun"].includes(valor("weekday")) || hora < 9 || hora >= 18;
}

/** O resultado em frases, para mandar ao dono ou mostrar a um cliente novo. */
export function resumirResultado(r: Relatorio): string {
  const n = (v: number) => v.toLocaleString("pt-BR");
  const pct = r.totalRespondidas > 0 ? Math.round((r.respondidasForaDoHorario / r.totalRespondidas) * 100) : 0;
  const frases = [
    `Nos últimos ${r.totalDias} dias, o atendimento automático conversou com ${n(r.totalAtendimentos)} ${r.totalAtendimentos === 1 ? "pessoa" : "pessoas"} e respondeu ${n(r.totalRespondidas)} ${r.totalRespondidas === 1 ? "mensagem" : "mensagens"}.`,
  ];
  if (pct === 100) frases.push("Todas chegaram à noite, cedo ou no fim de semana.");
  else if (pct > 0) frases.push(`De cada 100 mensagens respondidas, ${pct} chegaram à noite, cedo ou no fim de semana.`);
  if (r.reservaHabilitada && r.totalReservas) {
    frases.push(`${r.totalReservas === 1 ? "Entrou" : "Entraram"} ${n(r.totalReservas)} ${r.totalReservas === 1 ? "reserva" : "reservas"}, para ${n(r.totalPessoasReservas ?? 0)} pessoas.`);
  }
  return frases.join(" ");
}

/**
 * Monta o relatório (atendimentos, mensagens, reservas e — se a conta tiver o Agendador de
 * Stories — Stories publicados) de uma conta, pra um período de dias civis de São Paulo
 * (`inicioISO`/`fimISO` inclusivos dos dois lados). Usado tanto pela tela de preview
 * (/contas/[id]/relatorios) quanto pelo envio de e-mail (manual ou pelo cron semanal) — um lugar
 * só calculando os números, pra nunca a tela mostrar um valor e o e-mail mandar outro.
 */
export async function montarRelatorio(
  admin: ReturnType<typeof criarClienteAdmin>,
  contaId: string,
  periodo: { inicioISO: string; fimISO: string }
): Promise<Relatorio> {
  const { inicioISO, fimISO } = periodo;
  const totalDias = Math.round((Date.parse(fimISO) - Date.parse(inicioISO)) / (24 * 60 * 60 * 1000)) + 1;
  const { inicio, fim } = limitesDoPeriodoEmSaoPauloISO(inicioISO, fimISO);

  const [{ data: conta }, { data: config }, atendimentosBrutos] = await Promise.all([
    admin.from("chatbot_accounts").select("page_name, instagram_user_id").eq("id", contaId).maybeSingle(),
    admin
      .from("chatbot_account_settings")
      .select("agendador_stories_habilitado, reserva_habilitada")
      .eq("account_id", contaId)
      .maybeSingle(),
    buscarTudo((de, ate) =>
      admin
        .from("chatbot_atendimentos")
        .select("instagram_scoped_id, cliente_nome, cliente_username, criado_em, mensagem_recebida_em, status")
        .eq("account_id", contaId)
        .gte("criado_em", inicio)
        .lt("criado_em", fim)
        .order("criado_em", { ascending: true })
        .order("id")
        .range(de, ate)
    ),
  ]);

  const totalMensagens = atendimentosBrutos.length;
  // "Atendimentos" = pessoas ÚNICAS (mesmo critério de sempre — ver /contas/[id]/atendimentos),
  // não linhas: uma pessoa pode ter trocado várias mensagens no período.
  const totalAtendimentos = new Set(atendimentosBrutos.map((a) => a.instagram_scoped_id)).size;

  // Agrupado por cliente — "lista telefônica": uma linha por pessoa, com a primeira mensagem que
  // ela mandou no período e a resposta que demos pra ela (pra dar pra ver o tempo entre as duas),
  // mais quantas mensagens no total. A query já veio ordenada por criado_em ascendente, então a
  // PRIMEIRA linha de cada cliente que aparece é sempre a mais antiga dele no período.
  type LinhaAtendimento = (typeof atendimentosBrutos)[number];
  type ClienteAgregado = {
    nome: string | null;
    username: string | null;
    primeira: LinhaAtendimento;
    total: number;
    teveErro: boolean;
  };

  const porCliente = new Map<string, ClienteAgregado>();
  for (const a of atendimentosBrutos) {
    const atual = porCliente.get(a.instagram_scoped_id);
    if (!atual) {
      porCliente.set(a.instagram_scoped_id, {
        nome: a.cliente_nome,
        username: a.cliente_username,
        primeira: a,
        total: 1,
        teveErro: a.status === "erro",
      });
    } else {
      atual.total += 1;
      if (a.status === "erro") atual.teveErro = true;
    }
  }

  const atendimentos: AtendimentoAgrupado[] = Array.from(porCliente.values())
    .map((c) => ({
      clienteNome: c.nome,
      clienteUsername: c.username,
      diaISO: dataEmSaoPauloISO(c.primeira.criado_em),
      horarioMensagem: c.primeira.mensagem_recebida_em,
      horarioResposta: c.primeira.criado_em,
      totalMensagens: c.total,
      teveErro: c.teveErro,
    }))
    // Mais recente primeiro, mesmo critério já usado na tela de Atendimentos.
    .sort((a, b) => (a.horarioResposta < b.horarioResposta ? 1 : -1));

  const porDia = new Map<string, number>();
  for (let i = 0; i < totalDias; i++) {
    porDia.set(somarDiasISO(inicioISO, i), 0);
  }
  for (const a of atendimentosBrutos) {
    const dia = dataEmSaoPauloISO(a.criado_em);
    porDia.set(dia, (porDia.get(dia) ?? 0) + 1);
  }
  const mensagensPorDia: ResumoDoDia[] = Array.from(porDia.entries()).map(([dataISO, total]) => ({
    dataISO,
    rotulo: rotuloDoDia(dataISO),
    total,
  }));

  const mediaMensagensPorDia = Math.round((totalMensagens / totalDias) * 10) / 10;

  const diaComMaisMensagens = mensagensPorDia.reduce<{ dataISO: string; total: number } | null>(
    (melhor, dia) => (dia.total > 0 && (!melhor || dia.total > melhor.total) ? { dataISO: dia.dataISO, total: dia.total } : melhor),
    null
  );

  const totalComErro = atendimentosBrutos.filter((a) => a.status === "erro").length;

  const respondidas = atendimentosBrutos.filter((a) => a.status === "respondido");
  const respondidasForaDoHorario = respondidas.filter((a) => foraDoHorarioComercial(a.mensagem_recebida_em ?? a.criado_em)).length;

  const temposDeResposta = atendimentosBrutos
    .filter((a) => a.status === "respondido" && a.mensagem_recebida_em)
    .map((a) => (Date.parse(a.criado_em) - Date.parse(a.mensagem_recebida_em as string)) / 1000)
    .filter((segundos) => segundos >= 0);

  const tempoMedioDeRespostaSegundos =
    temposDeResposta.length > 0
      ? Math.round(temposDeResposta.reduce((soma, s) => soma + s, 0) / temposDeResposta.length)
      : null;

  const reservaHabilitada = config?.reserva_habilitada ?? false;
  let totalReservas: number | null = null;
  let totalPessoasReservas: number | null = null;

  if (reservaHabilitada) {
    const { data: reservasBrutas } = await admin
      .from("chatbot_reservations")
      .select("quantidade_pessoas")
      .eq("account_id", contaId)
      .gte("confirmado_em", inicio)
      .lt("confirmado_em", fim);

    totalReservas = (reservasBrutas ?? []).length;
    totalPessoasReservas = (reservasBrutas ?? []).reduce((soma, r) => soma + (r.quantidade_pessoas ?? 0), 0);
  }

  const storiesHabilitado = config?.agendador_stories_habilitado ?? false;
  let storiesConectado = false;
  let totalStoriesPublicados: number | null = null;
  let totalStoriesComErro: number | null = null;
  let storiesPorDia: StoriesPorDia[] | null = null;

  if (storiesHabilitado && conta?.instagram_user_id) {
    const { data: contaStories } = await admin
      .from("accounts")
      .select("id")
      .eq("ig_user_id", conta.instagram_user_id)
      .maybeSingle();

    if (contaStories) {
      storiesConectado = true;

      // TRÊS fontes de Story publicado no Agendador, contadas juntas: a rotina semanal de sempre
      // (schedule_slots -> publish_log), o "AutoStory" — Stories automáticos via Google Drive,
      // sub-módulo de 17/09/2026 (ver supabase/story-drive-automation.sql no repo do Agendador),
      // que grava em story_posts — e o "Ciclo de Categorias" (story_ciclo_categoria /
      // story_ciclo_horario / story_ciclo_item / story_ciclo_posts), um TERCEIRO motor de
      // publicação, achado em 30/09/2026 direto no banco (tabelas com dados reais, contas
      // publicando de verdade) mas sem NENHUM código correspondente em nenhum dos repositórios do
      // GitHub do Victor — grava direto no Supabase compartilhado por fora desses apps. Mesmo
      // padrão dos outros dois: filtra por scheduled_at e status, conta junto.
      // Achado em 30/09/2026 (pedido do Victor) que o relatório só somava a primeira fonte, depois
      // que só somava as duas primeiras — cada fonte nova destrava um pedaço de Stories publicados
      // que o relatório vinha subestimando (conferido: Único Sushi Bar teve 5 publicações pelo
      // Ciclo de Categorias nos últimos 30 dias que não entravam em nenhuma das outras duas).
      const [{ data: publicacoesBrutas }, { data: autoStoriesBrutos }, { data: cicloStoriesBrutos }] =
        await Promise.all([
          admin
            .from("publish_log")
            .select("scheduled_for, status")
            .eq("account_id", contaStories.id)
            .gte("scheduled_for", inicioISO)
            .lte("scheduled_for", fimISO),
          admin
            .from("story_posts")
            .select("scheduled_at, status")
            .eq("account_id", contaStories.id)
            .gte("scheduled_at", inicio)
            .lt("scheduled_at", fim),
          admin
            .from("story_ciclo_posts")
            .select("scheduled_at, status")
            .eq("account_id", contaStories.id)
            .gte("scheduled_at", inicio)
            .lt("scheduled_at", fim),
        ]);

      const sucessosSemanal = (publicacoesBrutas ?? []).filter((p) => p.status === "success").length;
      const errosSemanal = (publicacoesBrutas ?? []).filter((p) => p.status === "error").length;
      const sucessosAutoStory = (autoStoriesBrutos ?? []).filter((p) => p.status === "success").length;
      const errosAutoStory = (autoStoriesBrutos ?? []).filter((p) => p.status === "error").length;
      const sucessosCiclo = (cicloStoriesBrutos ?? []).filter((p) => p.status === "success").length;
      const errosCiclo = (cicloStoriesBrutos ?? []).filter((p) => p.status === "error").length;

      totalStoriesPublicados = sucessosSemanal + sucessosAutoStory + sucessosCiclo;
      totalStoriesComErro = errosSemanal + errosAutoStory + errosCiclo;

      const diasComStories = new Map<string, number>();
      for (const p of publicacoesBrutas ?? []) {
        if (p.status !== "success") continue;
        diasComStories.set(p.scheduled_for, (diasComStories.get(p.scheduled_for) ?? 0) + 1);
      }
      for (const p of autoStoriesBrutos ?? []) {
        if (p.status !== "success") continue;
        const dia = dataEmSaoPauloISO(p.scheduled_at);
        diasComStories.set(dia, (diasComStories.get(dia) ?? 0) + 1);
      }
      for (const p of cicloStoriesBrutos ?? []) {
        if (p.status !== "success") continue;
        const dia = dataEmSaoPauloISO(p.scheduled_at);
        diasComStories.set(dia, (diasComStories.get(dia) ?? 0) + 1);
      }
      storiesPorDia = Array.from(diasComStories.entries())
        .map(([dataISO, total]) => ({ dataISO, total }))
        .sort((a, b) => (a.dataISO < b.dataISO ? 1 : -1));
    }
  }

  return {
    contaId,
    contaNome: conta?.page_name ?? "",
    inicioISO,
    fimISO,
    totalDias,
    totalAtendimentos,
    totalMensagens,
    mediaMensagensPorDia,
    diaComMaisMensagens,
    totalComErro,
    totalRespondidas: respondidas.length,
    respondidasForaDoHorario,
    tempoMedioDeRespostaSegundos,
    mensagensPorDia,
    atendimentos,
    reservaHabilitada,
    totalReservas,
    totalPessoasReservas,
    storiesHabilitado,
    storiesConectado,
    totalStoriesPublicados,
    totalStoriesComErro,
    storiesPorDia,
  };
}
