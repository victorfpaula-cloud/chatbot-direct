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

function br(iso: string): string {
  const [a, m, d] = iso.split("-");
  const dia = new Date(Date.UTC(+a, +m - 1, +d)).getUTCDay();
  return `${d}/${m}/${a} (${NOMES[dia]})`;
}

/**
 * Calendário oficial de fechamentos, vindo dos campos da tela de Reserva (dias da semana fechados
 * e datas bloqueadas). Vale MAIS que a base de conhecimento: assim o bot nunca diz "estamos
 * abertos" num dia marcado como fechado, mesmo que a base de texto não cite aquele dia.
 * Datas bloqueadas e dias marcados à mão valem pra toda conta (ex: Dona Baunilha, que não usa
 * Reserva). Já os horários por dia só valem com Reserva ligada: eles vêm com um padrão que muita
 * conta nunca revisou. Vazio = nada.
 */
export function montarInstrucaoDeDiasFechados(config: Config | null | undefined, agora: Date): string {
  if (!config) return "";
  const usaReserva = Boolean(config.reserva_habilitada);

  let semana: number[] = [];
  if (config.reserva_modo === "horario") {
    if (usaReserva && Array.isArray(config.reserva_horarios) && config.reserva_horarios.length > 0) {
      semana = [0, 1, 2, 3, 4, 5, 6].filter((d) => !config.reserva_horarios!.some((h) => h.dia === d && h.ativo));
    }
  } else if (Array.isArray(config.reserva_dias_fechados)) {
    semana = [...config.reserva_dias_fechados].filter((d) => d >= 0 && d <= 6).sort();
  }

  const hoje = hojeISO(agora);
  const datas = config.reserva_datas_bloqueadas?.trim()
    ? Array.from(parseDatasBloqueadas(config.reserva_datas_bloqueadas)).filter((d) => d >= hoje).sort().slice(0, 40)
    : [];

  if (semana.length === 0 && datas.length === 0) return "";

  const linhas = ["CALENDÁRIO OFICIAL DE FECHAMENTOS (tem prioridade sobre a base de conhecimento; em caso de conflito, siga este, inclusive se a base disser 'todos os dias' ou 'inclusive feriados'):"];
  if (semana.length) linhas.push(`- Fechado SEMPRE em: ${semana.map((d) => NOMES[d]).join(", ")}.`);
  if (datas.length) linhas.push(`- Fechado nas datas: ${datas.map(br).join("; ")}.`);
  linhas.push(`Se a pessoa perguntar de um desses dias (ou de hoje/amanhã caindo nele), diga claramente que não abrimos nesse dia${usaReserva ? " e não aceitamos reserva" : ""}. Nunca diga que está aberto num dia desta lista.`);
  return linhas.join("\n");
}
