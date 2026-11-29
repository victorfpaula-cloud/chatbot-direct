import { NextRequest, NextResponse } from "next/server";
import { criarClienteAdmin } from "@/lib/supabase/admin";
import { assinaturaValida } from "@/lib/metaMessaging";
import { enviarMensagemWhatsApp } from "@/lib/whatsappMessaging";
import { responderComGemini } from "@/lib/respostaAutomatica";

// WhatsApp direto via Meta Cloud API (28/11/2026, pedido do Victor) — MESMO Meta App do
// Instagram, por isso reaproveita a mesma verificação de assinatura/token já usada em
// webhook/instagram/route.ts (META_APP_SECRET e META_WEBHOOK_VERIFY_TOKEN são por App, não por
// produto). De propósito uma função só: responder com Gemini/base de conhecimento — SEM fluxo de
// reserva/lead (pedido explícito: "essa seria a única função"). Mensagem que não é texto (áudio,
// imagem, figurinha...) é ignorada silenciosamente, mesmo espírito do webhook do Instagram.
export const maxDuration = 60;

export async function GET(request: NextRequest) {
  const modo = request.nextUrl.searchParams.get("hub.mode");
  const tokenRecebido = request.nextUrl.searchParams.get("hub.verify_token");
  const challenge = request.nextUrl.searchParams.get("hub.challenge");

  const tokenEsperado = process.env.META_WEBHOOK_VERIFY_TOKEN;

  if (modo === "subscribe" && tokenEsperado && tokenRecebido === tokenEsperado && challenge) {
    return new NextResponse(challenge, { status: 200 });
  }

  return new NextResponse("Verificação falhou.", { status: 403 });
}

export async function POST(request: NextRequest) {
  const corpoBruto = await request.text();
  const assinatura = request.headers.get("x-hub-signature-256");

  if (!assinaturaValida(corpoBruto, assinatura)) {
    return new NextResponse("Assinatura inválida.", { status: 403 });
  }

  let payload: any;
  try {
    payload = JSON.parse(corpoBruto);
  } catch {
    return NextResponse.json({ ok: true });
  }

  const admin = criarClienteAdmin();

  const entradas: any[] = Array.isArray(payload?.entry) ? payload.entry : [];

  for (const entrada of entradas) {
    const mudancas: any[] = Array.isArray(entrada?.changes) ? entrada.changes : [];

    for (const mudanca of mudancas) {
      try {
        await processarMudanca(admin, mudanca?.value);
      } catch (erro) {
        console.error("Erro processando evento de mensagem do WhatsApp:", erro);
      }
    }
  }

  return NextResponse.json({ ok: true });
}

async function processarMudanca(admin: ReturnType<typeof criarClienteAdmin>, valor: any): Promise<void> {
  const phoneNumberId: string | undefined = valor?.metadata?.phone_number_id;
  const mensagens: any[] = Array.isArray(valor?.messages) ? valor.messages : [];

  if (!phoneNumberId || mensagens.length === 0) return;

  // Uma conta por número (ver migration chatbot_whatsapp_contas) — número desconhecido ou conta
  // com o WhatsApp desligado: ignora em silêncio, nunca responde.
  const { data: contaWhatsapp } = await admin
    .from("chatbot_whatsapp_contas")
    .select("account_id, access_token, habilitado")
    .eq("phone_number_id", phoneNumberId)
    .maybeSingle();

  if (!contaWhatsapp?.habilitado) return;

  for (const mensagem of mensagens) {
    try {
      await processarMensagem(admin, phoneNumberId, contaWhatsapp.account_id, contaWhatsapp.access_token, mensagem);
    } catch (erro) {
      console.error("Erro processando mensagem individual do WhatsApp:", erro);
    }
  }
}

async function processarMensagem(
  admin: ReturnType<typeof criarClienteAdmin>,
  phoneNumberId: string,
  contaId: string,
  accessToken: string,
  mensagem: any
): Promise<void> {
  // Só mensagem de texto de verdade — áudio, figurinha, imagem, localização etc. são ignorados
  // (mesmo espírito do webhook do Instagram: sem isso, uma reação ou um áudio vira um atendimento
  // "respondido" sem o bot ter dito nada de útil).
  const texto: string | undefined = mensagem?.type === "text" ? mensagem?.text?.body : undefined;
  const waIdDoCliente: string | undefined = mensagem?.from;
  if (!texto || !waIdDoCliente) return;

  const conta = { id: contaId, access_token: accessToken, instagram_username: null, page_name: null };
  const resposta = await responderComGemini(admin, conta, waIdDoCliente, texto);
  if (!resposta) return;

  await enviarMensagemWhatsApp(phoneNumberId, accessToken, waIdDoCliente, resposta);
}
