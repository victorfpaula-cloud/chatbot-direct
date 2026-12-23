import { NextRequest, NextResponse } from "next/server";
import { criarClienteAdmin } from "@/lib/supabase/admin";
import { resolverAutorDaAcao } from "@/lib/reservasAutor";

/** Tira alguém da lista de espera. A linha continua no banco (status "removida"). */
export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  const admin = criarClienteAdmin();
  const formData = await request.formData();
  const destino = formData.get("redirect_to")?.toString() ?? "";
  const voltar = () => NextResponse.redirect(new URL(/^\/reservas(?![^?/])/.test(destino) ? destino : "/reservas", request.url), 303);

  const autor = await resolverAutorDaAcao(request, admin);
  if (!autor) return voltar();

  let consulta = admin.from("chatbot_lista_espera").update({ status: "removida" }).eq("id", params.id);
  // Funcionário só mexe na própria conta.
  if (autor.tipo === "funcionario") consulta = consulta.eq("account_id", autor.contaId);
  const { error } = await consulta;
  if (error) console.error("Falha ao remover da lista de espera:", error);
  return voltar();
}
