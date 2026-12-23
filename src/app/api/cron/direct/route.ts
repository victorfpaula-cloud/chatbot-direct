import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { criarClienteAdmin } from "@/lib/supabase/admin";
import { reprocessarEventosPendentes } from "@/lib/processarDirect";
import { avisarListaDeEspera, horarioDeFalarComCliente, lembrarReservasParadas } from "@/lib/tarefasDeReserva";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Tarefas de fundo do Direct: refazer mensagem que ficou sem resposta, lembrar reserva parada e
 * avisar a lista de espera. Quem chama é o pg_cron do Supabase (função chatbot_disparar_tarefas, a
 * cada 2 min), e só quando existe algo a fazer. O segredo fica no banco (chatbot_segredos_internos).
 */
export async function POST(request: NextRequest) {
  const admin = criarClienteAdmin();
  const { data: segredo } = await admin.from("chatbot_segredos_internos").select("valor").eq("chave", "cron_direct").maybeSingle();
  const recebido = Buffer.from(request.headers.get("x-cron-secret") ?? "");
  const esperado = Buffer.from(segredo?.valor ?? "");
  if (!esperado.length || recebido.length !== esperado.length || !crypto.timingSafeEqual(recebido, esperado)) {
    return NextResponse.json({ erro: "não autorizado" }, { status: 401 });
  }

  const podeFalar = horarioDeFalarComCliente();
  const [mensagens, lembretes, espera] = await Promise.allSettled([
    reprocessarEventosPendentes(admin),
    podeFalar ? lembrarReservasParadas(admin) : 0,
    podeFalar ? avisarListaDeEspera(admin) : null,
  ]);
  const resumo = Object.fromEntries(
    Object.entries({ mensagens, lembretes, espera }).map(([nome, r]) => {
      if (r.status === "fulfilled") return [nome, r.value];
      console.error(`Tarefa do Direct falhou (${nome}):`, r.reason);
      return [nome, "erro"];
    })
  );
  console.log("Tarefas do Direct:", JSON.stringify(resumo));
  return NextResponse.json({ ok: true, ...resumo });
}
