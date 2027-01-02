// Separado de franquia.ts para a tela (cliente) usar sem levar junto o acesso ao banco.
export const PERIODOS = [
  { chave: "hoje", rotulo: "Hoje", frase: "Hoje" },
  { chave: "7", rotulo: "7 dias", frase: "Nos últimos 7 dias" },
  { chave: "30", rotulo: "30 dias", frase: "Nos últimos 30 dias" },
  { chave: "3m", rotulo: "3 meses", frase: "Neste mês e nos 2 anteriores" },
  { chave: "12m", rotulo: "12 meses", frase: "Neste mês e nos 11 anteriores" },
] as const;
export type Periodo = (typeof PERIODOS)[number]["chave"];
export const lerPeriodo = (v: string | undefined): Periodo => PERIODOS.find((p) => p.chave === v)?.chave ?? "30";
