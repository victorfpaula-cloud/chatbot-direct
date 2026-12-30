import { NextRequest, NextResponse } from "next/server";
import { criarClienteAdmin } from "@/lib/supabase/admin";
import { fichaDoFormulario } from "@/lib/baseDoBot";
import { cadastroDoLink } from "@/lib/cadastros";

/** Público: o dono manda as informações pelo link dele. Só grava no cadastro; nada vai para o bot sem conferência. */
export async function POST(request: NextRequest, { params }: { params: { token: string } }) {
  const pagina = new URL(`/cadastro/${encodeURIComponent(params.token)}`, request.url);
  const admin = criarClienteAdmin();
  try {
    const cadastro = await cadastroDoLink(admin, params.token);
    if (cadastro) {
      const ficha = fichaDoFormulario(await request.formData());
      if (Object.keys(ficha).length === 0) pagina.searchParams.set("vazio", "1");
      else {
        const { error } = await admin
          .from("chatbot_cadastros")
          .update({ ficha, enviado_em: new Date().toISOString() })
          .eq("id", cadastro.id)
          .is("aplicado_em", null);
        if (error) throw error;
        pagina.searchParams.set("enviado", "1");
      }
    }
  } catch (e) {
    console.error("Falha ao receber cadastro do dono:", e);
    pagina.searchParams.set("falhou", "1");
  }
  return NextResponse.redirect(pagina, 303);
}
