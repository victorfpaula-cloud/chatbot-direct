import { NextRequest, NextResponse } from "next/server";
import { criarClienteAdmin } from "@/lib/supabase/admin";
import { COOKIE_DA_FRANQUIA, DIAS_DA_SESSAO, entrarNaFranquia } from "@/lib/franquiaAcesso";

export async function POST(request: NextRequest) {
  const form = await request.formData();
  const usuario = form.get("usuario")?.toString().trim().slice(0, 80) ?? "";
  const senha = form.get("senha")?.toString().slice(0, 200) ?? "";
  const resultado = usuario && senha ? await entrarNaFranquia(criarClienteAdmin(), usuario, senha) : { erro: "Preencha usuário e senha." };
  if ("erro" in resultado) {
    return NextResponse.redirect(new URL(`/franquia/login?erro=${encodeURIComponent(resultado.erro)}`, request.url), 303);
  }
  const resposta = NextResponse.redirect(new URL("/franquia", request.url), 303);
  resposta.cookies.set(COOKIE_DA_FRANQUIA, resultado.token, { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: DIAS_DA_SESSAO * 86_400 });
  return resposta;
}
