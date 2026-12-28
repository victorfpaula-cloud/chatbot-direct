/**
 * Fogos de Ano Novo na tela do funcionário: de 26 de dezembro a 1º de janeiro, no fuso de São Paulo
 * (a mesma data para o servidor e para qualquer aparelho). Volta sozinho no fim do ano seguinte.
 */

const FORMATADOR_SAO_PAULO = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Sao_Paulo",
  month: "2-digit",
  day: "2-digit",
});

export function ehEpocaDeAnoNovo(agora: Date = new Date()): boolean {
  const [mes, dia] = FORMATADOR_SAO_PAULO.format(agora).split("-").map(Number);
  return (mes === 12 && dia >= 26) || (mes === 1 && dia === 1);
}
