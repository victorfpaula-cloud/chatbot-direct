import { somarDiasISO } from "@/lib/datas";

// Sem nada de servidor aqui: a mesma conferência roda no formulário (resposta na hora) e na rota que grava.

export type NovaReserva = { data: string; periodo: string; pessoas: number; nome: string; whatsapp: string };

/** O primeiro campo que falta ou não faz sentido, já na frase pra equipe. null quando está tudo certo. */
export function oQueFaltaNaReserva(
  { data, periodo, pessoas, nome, whatsapp }: NovaReserva,
  { hoje, porHorario, periodos }: { hoje: string; porHorario: boolean; periodos: string[] }
): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) return "Escolha o dia.";
  if (data < hoje) return "Esse dia já passou.";
  if (data > somarDiasISO(hoje, 365)) return "Confira o ano da reserva.";
  if (porHorario && !/^([01]\d|2[0-3]):[0-5]\d$/.test(periodo)) return "Coloque o horário.";
  if (!porHorario && !periodos.includes(periodo)) return "Escolha almoço ou jantar.";
  if (!Number.isInteger(pessoas) || pessoas < 1 || pessoas > 500) return "Coloque quantas pessoas.";
  if (!nome) return "Escreva o nome.";
  if (whatsapp && whatsapp.replace(/\D/g, "").length < 8) return "Confira o WhatsApp: faltam números.";
  return null;
}
