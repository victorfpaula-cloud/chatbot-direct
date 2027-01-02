import { NextRequest, NextResponse } from "next/server";
import { criarClienteAdmin } from "@/lib/supabase/admin";
import { buscarFranquias, lerPeriodo } from "@/lib/franquia";
import { gerarPdfDaConta, gerarPdfDaFranquia, respostaComPdf } from "@/lib/pdf/gerar";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** PDF do painel de uma conta ou de uma franquia. Só com a sessão do painel (middleware). */
export async function GET(request: NextRequest) {
  const q = request.nextUrl.searchParams;
  const periodo = lerPeriodo(q.get("periodo") ?? undefined);
  const admin = criarClienteAdmin();
  const daFranquia = q.get("franquia");
  if (daFranquia) {
    const [franquia] = await buscarFranquias(admin, daFranquia);
    if (franquia?.unidades.length) return respostaComPdf(await gerarPdfDaFranquia(admin, franquia, periodo, franquia.unidades.find((u) => u.id === q.get("unidade"))?.id));
  } else if (q.get("conta")) {
    const pronto = await gerarPdfDaConta(admin, q.get("conta")!, periodo);
    if (pronto) return respostaComPdf(pronto);
  }
  return NextResponse.json({ erro: "Conta ou franquia não encontrada." }, { status: 404 });
}
