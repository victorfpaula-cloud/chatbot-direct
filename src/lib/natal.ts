/**
 * Enfeites de Natal da tela do funcionário (neve + gorrinho no avatar). Ficam ligados de 1º a 24 de
 * dezembro e saem sozinhos a partir do dia 25 (pedido do Victor), sempre no fuso de São Paulo —
 * a mesma data para o servidor e para qualquer aparelho, não importa onde ele esteja. Volta
 * sozinho no dezembro seguinte.
 */

const FORMATADOR_SAO_PAULO = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Sao_Paulo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/** Data de hoje em São Paulo, no formato AAAA-MM-DD. */
export function dataDeHojeEmSaoPaulo(agora: Date = new Date()): string {
  return FORMATADOR_SAO_PAULO.format(agora);
}

export function ehEpocaDeNatal(agora: Date = new Date()): boolean {
  const [, mes, dia] = dataDeHojeEmSaoPaulo(agora).split("-").map(Number);
  return mes === 12 && dia >= 1 && dia <= 24;
}
