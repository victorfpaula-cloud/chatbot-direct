import { NextRequest, NextResponse } from "next/server";
import { criarClienteAdmin } from "@/lib/supabase/admin";
import { COOKIE_DA_FRANQUIA, sairDaFranquia } from "@/lib/franquiaAcesso";

export async function POST(request: NextRequest) {
  await sairDaFranquia(criarClienteAdmin());
  const resposta = NextResponse.redirect(new URL("/franquia/login", request.url), 303);
  resposta.cookies.delete(COOKIE_DA_FRANQUIA);
  return resposta;
}
