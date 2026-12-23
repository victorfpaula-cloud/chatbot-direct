import { criarClienteAdmin } from "@/lib/supabase/admin";

type Admin = ReturnType<typeof criarClienteAdmin>;

export const STATUS_ATIVOS_DA_ESPERA = ["aguardando", "avisado", "equipe"];

/** Quem entra pelo link não tem Direct: o WhatsApp identifica a pessoa (repetir o pedido só atualiza). */
export function idDaEsperaPeloLink(whatsapp: string): string {
  const digitos = whatsapp.replace(/\D/g, "");
  return `externo:espera:${digitos.length > 11 && digitos.startsWith("55") ? digitos.slice(2) : digitos}`;
}

/** Põe (ou atualiza) a pessoa na lista de espera daquele dia+período. */
export async function entrarNaListaDeEspera(admin: Admin, accountId: string, idDoCliente: string, dados: any): Promise<boolean> {
  const linha = {
    account_id: accountId,
    instagram_scoped_id: idDoCliente,
    cliente_nome: dados.nome ?? null,
    cliente_username: dados.username ?? null,
    whatsapp: dados.whatsapp ?? null,
    data_reserva: dados.data_reserva,
    periodo: dados.periodo ?? null,
    quantidade_pessoas: dados.quantidade_pessoas,
    status: "aguardando",
    avisado_em: null,
  };
  const { data: existente } = await admin
    .from("chatbot_lista_espera")
    .select("id")
    .eq("account_id", accountId)
    .eq("instagram_scoped_id", idDoCliente)
    .eq("data_reserva", dados.data_reserva)
    .in("status", STATUS_ATIVOS_DA_ESPERA)
    .limit(1)
    .maybeSingle();
  const { error } = existente
    ? await admin.from("chatbot_lista_espera").update(linha).eq("id", existente.id)
    : await admin.from("chatbot_lista_espera").insert(linha);
  if (error) console.error("Falha ao gravar na lista de espera:", error);
  return !error;
}

/** A pessoa reservou (ou desistiu): sai da fila daquele dia. Nunca derruba quem chama. */
export async function encerrarEspera(
  admin: Admin,
  accountId: string,
  idDoCliente: string,
  dataReserva: string | null | undefined,
  status: "atendida" | "desistiu"
): Promise<void> {
  if (!dataReserva) return;
  const { error } = await admin
    .from("chatbot_lista_espera")
    .update({ status })
    .eq("account_id", accountId)
    .eq("instagram_scoped_id", idDoCliente)
    .eq("data_reserva", dataReserva)
    .in("status", STATUS_ATIVOS_DA_ESPERA);
  if (error) console.error("Falha ao encerrar lista de espera:", error);
}

/** Resposta à oferta da lista. Qualquer outra coisa é null: a pessoa mudou de assunto. */
export function interpretarRespostaDaEspera(texto: string | undefined): boolean | null {
  const t = (texto ?? "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[^a-z ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (/^(sim|s|quero|sim quero|quero sim|sim me avise|me avise|me avisa|pode|pode sim|pode avisar|claro|ok|por favor|sim por favor)$/.test(t)) return true;
  if (/^(nao|n|nao obrigad[oa]|nao quero|nao precisa|obrigad[oa]|deixa|cancelar|cancela)$/.test(t)) return false;
  return null;
}
