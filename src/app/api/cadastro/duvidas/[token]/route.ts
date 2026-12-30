import { NextRequest, NextResponse } from "next/server";
import { criarClienteAdmin } from "@/lib/supabase/admin";
import { contaDoLink, receberRespostas } from "@/lib/duvidasDoDono";

export const maxDuration = 60;

/** Público: o dono responde as dúvidas pelo link dele. Nada vai para o bot sem aprovação no painel. */
export async function POST(request: NextRequest, { params }: { params: { token: string } }) {
  const pagina = new URL(`/cadastro/duvidas/${encodeURIComponent(params.token)}`, request.url);
  const admin = criarClienteAdmin();
  try {
    const conta = await contaDoLink(admin, params.token);
    if (conta) {
      const respostas: Record<string, string> = {};
      for (const [nome, valor] of await request.formData()) {
        if (nome.startsWith("resposta_") && typeof valor === "string") respostas[nome.slice("resposta_".length)] = valor;
      }
      pagina.searchParams.set((await receberRespostas(admin, conta.id, respostas)) > 0 ? "enviado" : "vazio", "1");
    }
  } catch (e) {
    console.error("Falha ao receber respostas do dono:", e);
    pagina.searchParams.set("falhou", "1");
  }
  return NextResponse.redirect(pagina, 303);
}
