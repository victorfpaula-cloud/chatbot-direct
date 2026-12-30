import { NextRequest, NextResponse } from "next/server";
import { criarClienteAdmin } from "@/lib/supabase/admin";
import { responderTeste } from "@/lib/respostaAutomatica";

export const maxDuration = 60;

/** Conversa de teste do painel. Exige login (middleware). Não manda nada para ninguém nem grava. */
export async function POST(request: NextRequest) {
  const corpo = await request.json().catch(() => null);
  const mensagem = typeof corpo?.mensagem === "string" ? corpo.mensagem.trim().slice(0, 1000) : "";
  if (!mensagem) return NextResponse.json({ erro: "Escreva uma mensagem." }, { status: 400 });
  const historico = (Array.isArray(corpo.historico) ? corpo.historico : [])
    .slice(-10)
    .map((t: any) => ({ mensagemDoCliente: String(t?.pergunta ?? "").slice(0, 1000), respostaEnviada: String(t?.resposta ?? "").slice(0, 4000) }))
    .filter((t: { mensagemDoCliente: string; respostaEnviada: string }) => t.mensagemDoCliente && t.respostaEnviada);

  const admin = criarClienteAdmin();
  try {
    let origem: { contaId: string } | { ficha: unknown };
    if (corpo.cadastro_id) {
      const { data, error } = await admin.from("chatbot_cadastros").select("ficha").eq("id", String(corpo.cadastro_id)).maybeSingle();
      if (error) throw error;
      if (!data) return NextResponse.json({ erro: "Cadastro não encontrado." }, { status: 404 });
      origem = { ficha: data.ficha };
    } else origem = { contaId: String(corpo.conta_id ?? "") };

    const r = await responderTeste(admin, origem, historico, mensagem);
    if (!r) return NextResponse.json({ mensagens: [], aviso: "A base desta conta está vazia, então o bot ficaria em silêncio." });
    if (r.tipo === "reserva") return NextResponse.json({ mensagens: [], aviso: "Aqui o bot começaria a reserva, perguntando o dia e o número de pessoas." });
    return NextResponse.json({ mensagens: r.mensagens, aviso: r.tipo === "palavra_chave" ? "Resposta pronta, de uma palavra-chave." : undefined });
  } catch (e) {
    console.error("Falha na conversa de teste:", e);
    return NextResponse.json({ erro: "O bot não conseguiu responder agora. Tente de novo." }, { status: 502 });
  }
}
