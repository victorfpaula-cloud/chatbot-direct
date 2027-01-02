import { NextRequest, NextResponse } from "next/server";
import { criarClienteAdmin } from "@/lib/supabase/admin";
import { enviarRelatorioPorEmail } from "@/lib/email";
import { gerarPdfDaConta } from "@/lib/pdf/gerar";
import { ultimosDiasTerminandoOntemEmSaoPauloISO } from "@/lib/datas";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/**
 * Disparado pelo Cron da Vercel toda segunda-feira de manhã (ver vercel.json) — manda o relatório
 * dos últimos 7 dias (terminando ontem, domingo — a semana que acabou de passar) pro e-mail
 * cadastrado em toda conta que ligou "Enviar automaticamente" em /contas/[id]/relatorios.
 *
 * Mesma proteção por Authorization/CRON_SECRET de /api/cron/lembrete-reservas (ver comentário lá).
 * Uma conta falhando (Resend fora do ar, e-mail inválido, etc.) não pode travar o envio das
 * outras — por isso cada envio roda dentro do próprio try/catch, e o resultado de todas aparece
 * na resposta pra dar pra conferir no log da Vercel depois.
 */
export async function GET(request: NextRequest) {
  const segredo = process.env.CRON_SECRET;
  const autorizacao = request.headers.get("authorization");
  if (!segredo || autorizacao !== `Bearer ${segredo}`) {
    return NextResponse.json({ erro: "não autorizado" }, { status: 401 });
  }

  const admin = criarClienteAdmin();
  const periodo = ultimosDiasTerminandoOntemEmSaoPauloISO(7);

  const { data: contasHabilitadas } = await admin
    .from("chatbot_account_settings")
    .select("account_id, relatorio_email")
    .eq("relatorio_habilitado", true)
    .not("relatorio_email", "is", null);

  const resultados: { accountId: string; sucesso: boolean; erro?: string }[] = [];

  for (const config of contasHabilitadas ?? []) {
    const emails = (config.relatorio_email ?? "")
      .split(",")
      .map((v: string) => v.trim())
      .filter(Boolean);
    if (emails.length === 0) continue;
    try {
      const pronto = await gerarPdfDaConta(admin, config.account_id, "7", periodo.fimISO);
      if (!pronto) continue;
      const resultado = await enviarRelatorioPorEmail(emails, pronto);
      resultados.push({ accountId: config.account_id, ...resultado });

      if (resultado.sucesso) {
        await admin
          .from("chatbot_account_settings")
          .update({ relatorio_ultimo_envio_em: new Date().toISOString() })
          .eq("account_id", config.account_id);
      }
    } catch (erro) {
      console.error(`Falha ao processar relatório semanal da conta ${config.account_id}:`, erro);
      resultados.push({ accountId: config.account_id, sucesso: false, erro: "Erro inesperado" });
    }
  }

  return NextResponse.json({ ok: true, periodo, resultados });
}
