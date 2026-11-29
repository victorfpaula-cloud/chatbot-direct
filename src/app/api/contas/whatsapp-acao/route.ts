import { NextRequest, NextResponse } from "next/server";
import { criarClienteAdmin } from "@/lib/supabase/admin";

// Ações do módulo WhatsApp direto (28/11/2026) — mora numa tabela própria
// (chatbot_whatsapp_contas), mesmo espírito de /api/cardapio/acao: uma rota só, com a ação
// dentro do formulário. Protegida pelo middleware (sessão obrigatória).
export async function POST(request: NextRequest) {
  const f = await request.formData();
  const accountId = f.get("account_id")?.toString() ?? "";
  const acao = f.get("acao")?.toString() ?? "";
  const voltarPara = f.get("redirect_to")?.toString() || (accountId ? `/contas/${accountId}/whatsapp` : "/contas");

  if (!accountId) return NextResponse.redirect(new URL("/contas", request.url), 303);

  const admin = criarClienteAdmin();

  try {
    if (acao === "habilitar") {
      const { error } = await admin.from("chatbot_whatsapp_contas").upsert(
        {
          account_id: accountId,
          habilitado: f.get("habilitar")?.toString() === "1",
          atualizado_em: new Date().toISOString(),
        },
        { onConflict: "account_id" }
      );
      if (error) throw error;
    } else if (acao === "salvar") {
      const phoneNumberId = f.get("phone_number_id")?.toString().trim() ?? "";
      const accessToken = f.get("access_token")?.toString().trim() ?? "";
      const mensagemLinkReserva = f.get("mensagem_link_reserva")?.toString().trim() ?? "";

      const linha: Record<string, unknown> = {
        account_id: accountId,
        phone_number_id: phoneNumberId,
        mensagem_link_reserva: mensagemLinkReserva || null,
        atualizado_em: new Date().toISOString(),
      };
      // Campo em branco mantém o token atual (ver CLASSE_AJUDA na página) — não sobrescreve com
      // vazio só porque a pessoa não digitou de novo.
      if (accessToken) linha.access_token = accessToken;

      const { error } = await admin.from("chatbot_whatsapp_contas").upsert(linha, { onConflict: "account_id" });
      if (error) throw error;
    } else {
      throw new Error("Ação desconhecida.");
    }

    return NextResponse.redirect(new URL(`${voltarPara}?salvo=1`, request.url), 303);
  } catch (erro) {
    console.error("WhatsApp: falha na ação", acao, erro);
    return NextResponse.redirect(
      new URL(`${voltarPara}?erro=${encodeURIComponent("Não foi possível salvar. Tente de novo.")}`, request.url),
      303
    );
  }
}
