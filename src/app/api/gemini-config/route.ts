import { NextRequest, NextResponse } from "next/server";
import { criarClienteAdmin } from "@/lib/supabase/admin";
import { fichaDoFormulario, limparFicha, manterDuvidasNovas } from "@/lib/baseDoBot";

/** Salva as telas Base e Jeito. Só mexe no que a tela mandou: uma nunca apaga o que é da outra. */
export async function POST(request: NextRequest) {
  const formData = await request.formData();
  const accountId = formData.get("account_id")?.toString();
  if (!accountId) return NextResponse.redirect(new URL("/contas", request.url));

  const texto = (campo: string) => formData.get(campo)?.toString() ?? "";
  const dados: Record<string, unknown> = {};
  for (const campo of ["tom_de_voz", "guardrails", "base_conhecimento"]) if (formData.has(campo)) dados[campo] = texto(campo);
  if (formData.has("cardapio_receitas_texto")) {
    dados.cardapio_receitas_texto = texto("cardapio_receitas_texto") || null;
    dados.cardapio_receitas_habilitado = formData.get("cardapio_receitas_habilitado") === "on";
  }
  if (formData.has("midia_presente")) dados.midia_direct_habilitada = formData.get("midia_direct_habilitada") === "on";

  const admin = criarClienteAdmin();
  let error: { message: string } | null = null;
  if (formData.has("ficha_presente")) {
    const atual = await admin.from("chatbot_account_settings").select("base_ficha").eq("account_id", accountId).maybeSingle();
    error = atual.error;
    dados.base_ficha = manterDuvidasNovas(fichaDoFormulario(formData), texto("duvidas_na_abertura"), limparFicha(atual.data?.base_ficha).duvidas);
  }
  if (!error) {
    ({ error } = await admin
      .from("chatbot_account_settings")
      .upsert({ account_id: accountId, ...dados, updated_at: new Date().toISOString() }, { onConflict: "account_id" }));
  }
  if (error) console.error("Falha ao salvar a base do bot:", error);

  const tela = `/contas/${accountId}/gemini${formData.get("tela") === "jeito" ? "/jeito" : ""}`;
  const fim = error ? `erro=${encodeURIComponent("Não deu para salvar. Tente de novo.")}` : "salvo=1";
  return NextResponse.redirect(new URL(`${tela}?${fim}`, request.url), 303);
}
