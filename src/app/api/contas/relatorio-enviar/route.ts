import { NextRequest, NextResponse } from "next/server";
import { criarClienteAdmin } from "@/lib/supabase/admin";
import { enviarRelatorioPorEmail } from "@/lib/email";
import { gerarPdfDaConta } from "@/lib/pdf/gerar";

export const maxDuration = 60;

// Botão "Enviar agora" da tela de relatórios — manda pro e-mail JÁ cadastrado nessa conta, sobre o
// período escolhido (7 ou 30 dias, terminando hoje). Ao contrário do cron semanal (que já espera
// acontecer erro isolado numa conta sem travar as outras), aqui o resultado precisa aparecer na
// tela pra quem clicou saber se funcionou de verdade — Resend aceita a chamada mesmo quando não
// vai entregar (ver aviso em src/lib/email.ts sobre a restrição do remetente onboarding@resend.dev).
export async function POST(request: NextRequest) {
  const formData = await request.formData();
  const accountId = formData.get("account_id")?.toString();
  const periodo = formData.get("dias")?.toString() === "7" ? "7" : "30";

  if (!accountId) {
    return NextResponse.redirect(new URL("/contas", request.url));
  }

  const admin = criarClienteAdmin();
  const { data: config } = await admin
    .from("chatbot_account_settings")
    .select("relatorio_email")
    .eq("account_id", accountId)
    .maybeSingle();

  const emails = (config?.relatorio_email ?? "")
    .split(",")
    .map((v: string) => v.trim())
    .filter(Boolean);

  if (emails.length === 0) {
    return NextResponse.redirect(
      new URL(
        `/contas/${accountId}/relatorios?erro=${encodeURIComponent("Cadastra um e-mail antes de enviar.")}`,
        request.url
      )
    );
  }

  let resultado: { sucesso: boolean; erro?: string };
  try {
    const pronto = await gerarPdfDaConta(admin, accountId, periodo);
    resultado = pronto ? await enviarRelatorioPorEmail(emails, pronto) : { sucesso: false, erro: "Conta não encontrada." };
  } catch (erro) {
    console.error("Falha ao montar o relatório em PDF:", erro);
    resultado = { sucesso: false, erro: "Não deu para montar o relatório. Tente de novo em um minuto." };
  }

  if (!resultado.sucesso) {
    return NextResponse.redirect(
      new URL(
        `/contas/${accountId}/relatorios?erro=${encodeURIComponent(
          resultado.erro ?? "Falha ao enviar o relatório."
        )}`,
        request.url
      )
    );
  }

  await admin
    .from("chatbot_account_settings")
    .update({ relatorio_ultimo_envio_em: new Date().toISOString() })
    .eq("account_id", accountId);

  return NextResponse.redirect(new URL(`/contas/${accountId}/relatorios?enviado=1&periodo=${periodo}`, request.url));
}
