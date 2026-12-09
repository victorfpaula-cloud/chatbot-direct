import { NextRequest, NextResponse } from "next/server";
import { criarClienteAdmin } from "@/lib/supabase/admin";
import { assinaturaValida } from "@/lib/metaMessaging";
import { enviarMensagemWhatsApp } from "@/lib/whatsappMessaging";
import { enviarRespostaEmPartes, responderComGemini } from "@/lib/respostaAutomatica";
import { mensagemBateComPalavraChaveDeReserva } from "@/lib/reservas";

// Mesmo domínio custom de src/middleware.ts (DOMINIOS_DA_RESERVA_EXTERNA) e de
// LinkExternoEditor.tsx — automesa.com.br/<slug> é reescrito por trás pra /r/<slug>.
const DOMINIO_RESERVA_EXTERNA = "automesa.com.br";

// Usada quando a conta não personalizou `mensagem_link_reserva` (aba WhatsApp) — mesmo texto que
// sempre existiu aqui, só que agora como fallback em vez de fixo.
const MENSAGEM_LINK_RESERVA_PADRAO = "Você pode fazer sua reserva direto por aqui: {link}";

// Quanto tempo o bot fica calado numa conversa depois do dono responder pelo próprio WhatsApp
// Business App (Coexistência, pedido do Victor 29/11/2026) — mesma janela de 24h usada pela
// própria Meta pra "sessão de atendimento" (depois disso, se o cliente escrever de novo sem o
// dono ter respondido nesse meio tempo, o bot volta a responder sozinho, sem precisar de nenhuma
// ação manual pra "reativar").
const PAUSA_POR_RESPOSTA_MANUAL_MS = 24 * 60 * 60 * 1000;

// WhatsApp direto via Meta Cloud API (28/11/2026, pedido do Victor) — MESMO Meta App do
// Instagram, por isso reaproveita a mesma verificação de assinatura/token já usada em
// webhook/instagram/route.ts (META_APP_SECRET e META_WEBHOOK_VERIFY_TOKEN são por App, não por
// produto). De propósito uma função só: responder com Gemini/base de conhecimento — SEM o fluxo
// de reserva com estado (perguntas de data/pessoas etc.) nem lead (pedido explícito: "essa seria
// a única função"). Reserva é a ÚNICA exceção dentro disso: se a conta tem Reserva ligada e a
// mensagem bate a palavra-chave configurada, manda o link externo de reserva (`/r/[slug]`) em vez
// de tentar replicar o fluxo guiado do Instagram por aqui (decisão com o Victor, 29/11/2026 — dois
// fluxos com estado em paralelo, por canais bem diferentes, seria complicado demais de manter).
// Mensagem que não é texto (áudio, imagem, figurinha...) é ignorada silenciosamente, mesmo
// espírito do webhook do Instagram.
//
// Coexistência (Victor, 29/11/2026): a maioria dos números já está logada no WhatsApp Business
// App no celular do dono, e vai continuar assim — o número entra na Cloud API SEM sair do app
// (ver orientação dada pra habilitar: Embedded Signup com a opção de Coexistência). Quando o dono
// responde pelo próprio app, a Meta manda um evento separado (`field: "smb_message_echoes"`, não
// "messages") — é esse evento que pausa o bot pra aquele cliente (ver chatbot_whatsapp_pausas),
// pra não ter os dois (dono e bot) respondendo a mesma pessoa ao mesmo tempo.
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
        if (mudanca?.field === "smb_message_echoes") {
          await processarEcosDoAppDoDono(admin, mudanca?.value);
        } else {
          await processarMudanca(admin, mudanca?.value);
        }
      } catch (erro) {
        console.error("Erro processando evento de mensagem do WhatsApp:", erro);
      }
    }
  }

  return NextResponse.json({ ok: true });
}

/**
 * Mensagem que o PRÓPRIO DONO mandou pelo WhatsApp Business App (Coexistência) — a Meta avisa
 * disso num evento à parte (`smb_message_echoes`), nunca junto do `messages` normal. Só grava a
 * pausa; não responde nada (óbvio: é o dono falando, não um cliente escrevendo pro bot).
 */
async function processarEcosDoAppDoDono(admin: ReturnType<typeof criarClienteAdmin>, valor: any): Promise<void> {
  const phoneNumberId: string | undefined = valor?.metadata?.phone_number_id;
  const ecos: any[] = Array.isArray(valor?.message_echoes) ? valor.message_echoes : [];
  if (!phoneNumberId || ecos.length === 0) return;

  const { data: contaWhatsapp } = await admin
    .from("chatbot_whatsapp_contas")
    .select("account_id")
    .eq("phone_number_id", phoneNumberId)
    .maybeSingle();

  if (!contaWhatsapp) return;

  // "to" é o cliente (quem o dono respondeu) — o campo exato pode variar um pouco conforme o
  // formato da Meta, então cobre as variações mais comuns em vez de travar numa só.
  const idsDeClientes = Array.from(
    new Set(ecos.map((eco) => eco?.to ?? eco?.recipient_id).filter((id): id is string => typeof id === "string"))
  );
  if (idsDeClientes.length === 0) return;

  await admin.from("chatbot_whatsapp_pausas").upsert(
    idsDeClientes.map((clienteWaId) => ({
      account_id: contaWhatsapp.account_id,
      cliente_wa_id: clienteWaId,
      pausado_em: new Date().toISOString(),
    })),
    { onConflict: "account_id,cliente_wa_id" }
  );
}

async function processarMudanca(admin: ReturnType<typeof criarClienteAdmin>, valor: any): Promise<void> {
  const phoneNumberId: string | undefined = valor?.metadata?.phone_number_id;
  const mensagens: any[] = Array.isArray(valor?.messages) ? valor.messages : [];

  if (!phoneNumberId || mensagens.length === 0) return;

  // Uma conta por número (ver migration chatbot_whatsapp_contas) — número desconhecido ou conta
  // com o WhatsApp desligado: ignora em silêncio, nunca responde.
  const { data: contaWhatsapp } = await admin
    .from("chatbot_whatsapp_contas")
    .select("account_id, access_token, habilitado, mensagem_link_reserva")
    .eq("phone_number_id", phoneNumberId)
    .maybeSingle();

  if (!contaWhatsapp?.habilitado) return;

  for (const mensagem of mensagens) {
    try {
      await processarMensagem(
        admin,
        phoneNumberId,
        contaWhatsapp.account_id,
        contaWhatsapp.access_token,
        contaWhatsapp.mensagem_link_reserva,
        mensagem
      );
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
  mensagemLinkReservaPersonalizada: string | null,
  mensagem: any
): Promise<void> {
  // Só mensagem de texto de verdade — áudio, figurinha, imagem, localização etc. são ignorados
  // (mesmo espírito do webhook do Instagram: sem isso, uma reação ou um áudio vira um atendimento
  // "respondido" sem o bot ter dito nada de útil).
  const texto: string | undefined = mensagem?.type === "text" ? mensagem?.text?.body : undefined;
  const waIdDoCliente: string | undefined = mensagem?.from;
  if (!texto || !waIdDoCliente) return;

  const { data: pausa } = await admin
    .from("chatbot_whatsapp_pausas")
    .select("pausado_em")
    .eq("account_id", contaId)
    .eq("cliente_wa_id", waIdDoCliente)
    .maybeSingle();

  if (pausa && Date.now() - new Date(pausa.pausado_em).getTime() < PAUSA_POR_RESPOSTA_MANUAL_MS) {
    // Dono respondeu esse cliente pelo próprio app há menos de 24h — bot fica calado, ele que
    // está cuidando dessa conversa.
    return;
  }

  const [{ data: contaChatbot }, { data: configReserva }] = await Promise.all([
    admin.from("chatbot_accounts").select("slug").eq("id", contaId).maybeSingle(),
    admin
      .from("chatbot_account_settings")
      .select("palavra_chave_reserva, reserva_habilitada")
      .eq("account_id", contaId)
      .maybeSingle(),
  ]);

  if (mensagemBateComPalavraChaveDeReserva(configReserva, texto)) {
    if (contaChatbot?.slug) {
      const link = `https://${DOMINIO_RESERVA_EXTERNA}/${contaChatbot.slug}`;
      const modelo = mensagemLinkReservaPersonalizada?.trim() || MENSAGEM_LINK_RESERVA_PADRAO;
      // "{link}" em qualquer lugar do texto personalizado (aba WhatsApp) é trocado pelo link de
      // verdade; se a pessoa escreveu a mensagem sem usar "{link}", acrescenta no final mesmo
      // assim — o link nunca pode ficar de fora.
      const textoFinal = modelo.includes("{link}") ? modelo.replaceAll("{link}", link) : `${modelo} ${link}`;
      await enviarMensagemWhatsApp(phoneNumberId, accessToken, waIdDoCliente, textoFinal);
      return;
    }
    // Reserva ligada mas sem link externo configurado ainda (aba Reserva/Agendamento, campo de
    // slug) — segue pro Gemini normal em vez de travar a conversa sem responder nada.
  }

  const conta = { id: contaId, access_token: accessToken, instagram_username: null, page_name: null };
  const resposta = await responderComGemini(admin, conta, waIdDoCliente, texto);
  if (!resposta) return;

  await enviarRespostaEmPartes(
    (parte) => enviarMensagemWhatsApp(phoneNumberId, accessToken, waIdDoCliente, parte),
    resposta
  );
}
