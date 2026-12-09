import { NextRequest, NextResponse } from "next/server";
import { criarClienteAdmin } from "@/lib/supabase/admin";
import { processarMensagemDeReserva } from "@/lib/reservas";

/**
 * TEMPORÁRIA — remover depois de usada. Inicia o fluxo de reserva (como se a pessoa tivesse digitado
 * "Reserva") para clientes que pediram reserva e ficaram sem resposta por causa de pausa indevida do
 * bot. Lê a fila `chatbot_reenvios_reserva`; só roda com o token de uso único gravado nessas linhas
 * (header `x-token`), e cada linha só é processada uma vez.
 */
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const token = request.headers.get("x-token");
  if (!token || token.length < 20) {
    return NextResponse.json({ erro: "não autorizado" }, { status: 401 });
  }

  const admin = criarClienteAdmin();

  const { data: pendentes, error } = await admin
    .from("chatbot_reenvios_reserva")
    .select("id, account_id, cliente_id")
    .eq("token", token)
    .is("processado_em", null);

  if (error) return NextResponse.json({ erro: error.message }, { status: 500 });
  if (!pendentes || pendentes.length === 0) {
    return NextResponse.json({ erro: "nada pendente para esse token" }, { status: 404 });
  }

  const resultados: { cliente_id: string; resultado: string }[] = [];

  for (const item of pendentes) {
    let resultado: string;
    try {
      const { data: conta } = await admin
        .from("chatbot_accounts")
        .select("id, access_token, instagram_username, page_name, active")
        .eq("id", item.account_id)
        .maybeSingle();

      if (!conta || !conta.active) {
        resultado = "conta inativa ou não encontrada";
      } else {
        const tratou = await processarMensagemDeReserva(admin, conta, item.cliente_id, { text: "Reserva" });
        resultado = tratou ? "fluxo de reserva iniciado" : "fluxo não iniciou (reserva desligada?)";
      }
    } catch (erroAoReenviar) {
      resultado = `erro: ${erroAoReenviar instanceof Error ? erroAoReenviar.message : String(erroAoReenviar)}`;
    }

    await admin
      .from("chatbot_reenvios_reserva")
      .update({ processado_em: new Date().toISOString(), resultado })
      .eq("id", item.id);

    resultados.push({ cliente_id: item.cliente_id, resultado });
  }

  return NextResponse.json({ ok: true, resultados });
}
