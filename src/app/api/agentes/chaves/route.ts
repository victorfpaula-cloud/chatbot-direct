import { NextResponse } from "next/server";
import { criarClienteAdmin } from "@/lib/supabase/admin";
import { gerarChave } from "@/lib/agente/chaves";

// Criar/revogar chaves — protegido pela sessão do admin (middleware: tudo fora da lista de
// exceções exige login). Nunca devolve hash; a chave inteira só sai aqui, uma vez.
export async function POST(req: Request) {
  const corpo = await req.json().catch(() => ({}));
  const admin = criarClienteAdmin();

  if (corpo?.acao === "revogar") {
    if (!corpo.id) return NextResponse.json({ erro: "id obrigatório" }, { status: 400 });
    await admin.from("chatbot_agent_keys").update({ revogada_em: new Date().toISOString() }).eq("id", corpo.id).is("revogada_em", null);
    return NextResponse.json({ ok: true });
  }

  const nome = String(corpo?.nome ?? "").trim();
  if (!nome || nome.length > 60) return NextResponse.json({ erro: "Dê um nome de até 60 caracteres." }, { status: 400 });
  const escopo = corpo?.escopo === "leitura" ? "leitura" : "total";
  const { count } = await admin.from("chatbot_agent_keys").select("id", { count: "exact", head: true }).is("revogada_em", null);
  if ((count ?? 0) >= 10) return NextResponse.json({ erro: "Limite de 10 chaves ativas. Revogue alguma antes." }, { status: 400 });

  const { chave, prefixo, hash } = gerarChave();
  const { data, error } = await admin.from("chatbot_agent_keys").insert({ nome, prefixo, key_hash: hash, escopo }).select("id").single();
  if (error) return NextResponse.json({ erro: error.message }, { status: 500 });
  return NextResponse.json({ id: data.id, chave });
}
