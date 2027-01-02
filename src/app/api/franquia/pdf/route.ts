import { NextRequest, NextResponse } from "next/server";
import { criarClienteAdmin } from "@/lib/supabase/admin";
import { buscarFranquias, lerPeriodo } from "@/lib/franquia";
import { franquiaDaSessao } from "@/lib/franquiaAcesso";
import { gerarPdfDaFranquia, respostaComPdf } from "@/lib/pdf/gerar";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** O franqueador baixa o painel dele. A franquia vem do login, nunca do endereço. */
export async function GET(request: NextRequest) {
  const admin = criarClienteAdmin();
  const id = await franquiaDaSessao(admin);
  const [franquia] = id ? await buscarFranquias(admin, id) : [];
  if (!franquia || !franquia.unidades.some((u) => u.ativa)) return NextResponse.redirect(new URL("/franquia/login", request.url));
  const unidade = franquia.unidades.find((u) => u.id === request.nextUrl.searchParams.get("unidade"))?.id;
  return respostaComPdf(await gerarPdfDaFranquia(admin, franquia, lerPeriodo(request.nextUrl.searchParams.get("periodo") ?? undefined), unidade));
}
