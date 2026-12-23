import { NextRequest, NextResponse } from "next/server";
import { ErroCardapio } from "@/lib/cardapio";
import { executarAcaoCardapio } from "@/lib/cardapioAcoes";

// Ações do módulo Cardápio digital. Uma rota só, com a ação dentro do formulário, para o módulo
// ficar isolado num lugar. Protegida pelo middleware (sessão obrigatória), como as demais /api.
export async function POST(request: NextRequest) {
  const f = await request.formData();
  const accountId = f.get("account_id")?.toString() ?? "";
  const acao = f.get("acao")?.toString() ?? "";
  const voltarPara = f.get("redirect_to")?.toString() || (accountId ? `/contas/${accountId}/cardapio` : "/contas");

  if (!accountId) return NextResponse.redirect(new URL("/contas", request.url), 303);

  try {
    await executarAcaoCardapio(accountId, acao, f);
    return NextResponse.redirect(new URL(`${voltarPara}?salvo=1`, request.url), 303);
  } catch (erro) {
    const mensagem = erro instanceof ErroCardapio ? erro.message : "Não foi possível salvar. Tente de novo.";
    if (!(erro instanceof ErroCardapio)) console.error("Cardápio digital: falha na ação", acao, erro);
    return NextResponse.redirect(new URL(`${voltarPara}?erro=${encodeURIComponent(mensagem)}`, request.url), 303);
  }
}
