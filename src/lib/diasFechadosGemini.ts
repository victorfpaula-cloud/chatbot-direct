import { parseDatasBloqueadas, type JanelaHorarioDoDia } from "@/lib/reservas";

const NOMES = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"];

type Config = {
  reserva_habilitada?: boolean | null;
  reserva_modo?: string | null;
  reserva_dias_fechados?: number[] | null;
  reserva_horarios?: JanelaHorarioDoDia[] | null;
  reserva_datas_bloqueadas?: string | null;
};

function hojeISO(agora: Date): string {
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" }).format(agora);
  return p; // AAAA-MM-DD
}

function diaDaSemana(iso: string): number {
  return new Date(`${iso}T00:00:00Z`).getUTCDay();
}

function diaSeguinte(iso: string): string {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function br(iso: string): string {
  const [a, m, d] = iso.split("-");
  return `${d}/${m}/${a} (${NOMES[diaDaSemana(iso)]})`;
}

/**
 * Dias da semana e datas em que a conta não abre. Datas bloqueadas e dias marcados à mão valem pra
 * toda conta (ex: Dona Baunilha, que não usa Reserva). Já os horários por dia só valem com Reserva
 * ligada: eles vêm com um padrão que muita conta nunca revisou.
 */
function fechamentosDaConta(config: Config): { semana: number[]; datas: Set<string> } {
  let semana: number[] = [];
  if (config.reserva_modo === "horario") {
    if (config.reserva_habilitada && Array.isArray(config.reserva_horarios) && config.reserva_horarios.length > 0) {
      semana = [0, 1, 2, 3, 4, 5, 6].filter((d) => !config.reserva_horarios!.some((h) => h.dia === d && h.ativo));
    }
  } else if (Array.isArray(config.reserva_dias_fechados)) {
    semana = [...config.reserva_dias_fechados].filter((d) => d >= 0 && d <= 6).sort();
  }
  const datas = config.reserva_datas_bloqueadas?.trim() ? parseDatasBloqueadas(config.reserva_datas_bloqueadas) : [];
  return { semana, datas: new Set(datas) };
}

/**
 * Calendário oficial de fechamentos, vindo dos campos da tela de Reserva (dias da semana fechados
 * e datas bloqueadas). Vale MAIS que a base de conhecimento: assim o bot nunca diz "estamos
 * abertos" num dia marcado como fechado, mesmo que a base de texto não cite aquele dia.
 * Vazio = nada.
 */
export function montarInstrucaoDeDiasFechados(config: Config | null | undefined, agora: Date): string {
  if (!config) return "";
  const usaReserva = Boolean(config.reserva_habilitada);
  const fechamentos = fechamentosDaConta(config);
  const semana = fechamentos.semana;
  const hoje = hojeISO(agora);
  const datas = Array.from(fechamentos.datas).filter((d) => d >= hoje).sort().slice(0, 40);

  if (semana.length === 0 && datas.length === 0) return "";

  const linhas = ["CALENDÁRIO OFICIAL DE FECHAMENTOS (tem prioridade sobre a base de conhecimento; em caso de conflito, siga este, inclusive se a base disser 'todos os dias' ou 'inclusive feriados'):"];
  if (semana.length) linhas.push(`- Fechado SEMPRE em: ${semana.map((d) => NOMES[d]).join(", ")}.`);
  if (datas.length) linhas.push(`- Fechado nas datas: ${datas.map(br).join("; ")}.`);
  linhas.push(`Se a pessoa perguntar de um desses dias (ou de hoje/amanhã caindo nele), diga claramente que não abrimos nesse dia${usaReserva ? " e não aceitamos reserva" : ""}. Nunca diga que está aberto num dia desta lista.`);
  return linhas.join("\n");
}

/**
 * Só existe quando hoje ou amanhã está fechado, e entra por ÚLTIMO no prompt. A lista acima sozinha
 * não bastou: na véspera de Natal, com o dia 24 na lista, o Gemini olhou o horário da quinta-feira
 * na base e disse "estamos abertos hoje até as 23h" pra dois clientes. Aqui a conta já vai feita.
 */
export function montarAvisoDeFechadoAgora(config: Config | null | undefined, agora: Date): string {
  if (!config) return "";
  const { semana, datas } = fechamentosDaConta(config);
  const fechado = (iso: string) => datas.has(iso) || semana.includes(diaDaSemana(iso));

  const hoje = hojeISO(agora);
  const amanha = diaSeguinte(hoje);
  if (!fechado(hoje) && !fechado(amanha)) return "";

  // Conta marcada como fechada todos os dias da semana: sem data pra prometer.
  let volta: string | null = fechado(hoje) ? amanha : diaSeguinte(amanha);
  for (let i = 0; volta && fechado(volta); i++) volta = i < 60 ? diaSeguinte(volta) : null;
  const sobreAVolta = volta ? ` O próximo dia sem fechamento marcado é ${br(volta)}: confira na base o horário desse dia antes de informar.` : "";

  if (!fechado(hoje)) {
    return `ATENÇÃO: AMANHÃ, ${br(amanha)}, NÃO ABRIMOS, mesmo que as informações acima tragam horário pra esse dia da semana. Se a pessoa falar de amanhã, diga isso.${sobreAVolta}`;
  }
  return `ATENÇÃO, ISTO VALE MAIS QUE TUDO ACIMA: HOJE, ${br(hoje)}, ESTAMOS FECHADOS O DIA TODO. Não estamos atendendo agora e não vamos abrir mais tarde, mesmo que as informações acima tragam horário pra esse dia da semana.${fechado(amanha) ? ` Amanhã, ${br(amanha)}, também não abrimos.` : ""}${sobreAVolta} Nunca diga que hoje estamos abertos, atendendo ou servindo, e não convide a pessoa pra vir hoje. Se ela só cumprimentar ou perguntar algo que dependa de hoje (horário, mesa, preço de hoje, pedido), avise com simpatia que hoje não abrimos; se já avisou nesta conversa, não precisa repetir.`;
}
