import { NextRequest, NextResponse } from "next/server";
import { criarClienteAdmin } from "@/lib/supabase/admin";
import { assinaturaValida } from "@/lib/metaMessaging";
import { MensagemNaoRegistrada, processarEventoDeMensagem } from "@/lib/processarDirect";

// Sem isso, a Vercel usa o padrão de 10s — insuficiente pra esperar a ponte com o ShoppingHub
// processar uma menção de Story (baixa+comprimi a mídia do lado dele antes de responder, pode levar
// até ~48s em vídeo — ver maxDuration em shoppinghub/api/cron/publicar-mencoes) ou pra esperar a
// resposta do Gemini via bridge de mensagem.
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

  let pedirDeNovo = false;

  for (const entrada of entradas) {
    const eventosDeMensagem: any[] = Array.isArray(entrada?.messaging) ? entrada.messaging : [];

    for (const evento of eventosDeMensagem) {
      try {
        if (evento?.message?.is_echo) await processarEcoDeMensagem(admin, evento);
        else await processarEventoDeMensagem(admin, evento);
      } catch (erro) {
        if (erro instanceof MensagemNaoRegistrada) pedirDeNovo = true;
        console.error("Erro processando evento de mensagem do Direct:", erro);
      }
    }
  }

  // Banco fora do ar: a mensagem nem chegou a ser registrada, então a Meta precisa mandar de novo
  // (o que já foi atendido neste mesmo lote é ignorado pelo message_id).
  if (pedirDeNovo) return NextResponse.json({ ok: false }, { status: 503 });
  return NextResponse.json({ ok: true });
}

// Pausa do bot quando um HUMANO responde manualmente pelo Instagram. Regra de ouro: na dúvida, NÃO
// pausa — pausar sem querer deixa o cliente falando sozinho (aconteceu: o eco do próprio bot virava
// pausa e a reserva travava no meio). Só grava a pausa se TODAS as proteções abaixo passarem, e
// qualquer erro inesperado aqui resulta em "não pausa". Quanto tempo dura a pausa: mesmo valor de
// PAUSA_POR_INTERVENCAO_HUMANA_MS em src/lib/respostaAutomatica.ts (lá ela é CONFERIDA).
const JANELA_ECO_DO_BOT_MS = 90 * 1000;
const TIMEOUT_RESERVA_EM_ANDAMENTO_MS = 60 * 60 * 1000;

async function processarEcoDeMensagem(admin: ReturnType<typeof criarClienteAdmin>, evento: any) {
  try {
    const mensagemOriginal = evento?.message;

    // 1) Echo mandado pelo NOSSO app (a Meta nem sempre inclui app_id, por isso há mais proteções).
    const appIdDoEcho: string | undefined = mensagemOriginal?.app_id;
    if (appIdDoEcho && appIdDoEcho === process.env.META_APP_ID) return;

    // Num echo a direção inverte: quem manda é a página (sender), quem recebe é o cliente
    // (recipient) — o oposto de uma mensagem normal recebida.
    const idDaPagina: string | undefined = evento?.sender?.id;
    const idDoCliente: string | undefined = evento?.recipient?.id;
    if (!idDaPagina || !idDoCliente) return;

    // 2) O mid desse echo é de uma mensagem que o bot mandou, OU o bot acabou de falar com esse
    //    cliente (janela curta). Se não achar de primeira, espera um instante e confere de novo:
    //    o echo pode chegar antes do registro do envio terminar de ser gravado.
    const midDoEcho: string | undefined = mensagemOriginal?.mid;
    const botFaloucomEsseCliente = async (): Promise<boolean> => {
      if (midDoEcho) {
        const { data: porMid, error } = await admin
          .from("chatbot_direct_mids_enviados")
          .select("mid")
          .eq("mid", midDoEcho)
          .maybeSingle();
        if (error) throw error;
        if (porMid) return true;
      }
      const { data: recente, error: erroRecente } = await admin
        .from("chatbot_direct_mids_enviados")
        .select("mid")
        .eq("cliente_id", idDoCliente)
        .gte("enviado_em", new Date(Date.now() - JANELA_ECO_DO_BOT_MS).toISOString())
        .limit(1)
        .maybeSingle();
      if (erroRecente) throw erroRecente;
      return Boolean(recente);
    };
    if (await botFaloucomEsseCliente()) return;
    await new Promise((resolve) => setTimeout(resolve, 1500));
    if (await botFaloucomEsseCliente()) return;

    const { data: conta, error: erroConta } = await admin
      .from("chatbot_accounts")
      .select("id")
      .eq("instagram_user_id", idDaPagina)
      .eq("active", true)
      .maybeSingle();
    if (erroConta) throw erroConta;
    if (!conta) return;

    // 3) O texto do echo bate com uma resposta que o bot acabou de mandar pra esse cliente.
    //    (ilike e não igualdade: a resposta pode sair em partes, cada echo traz só uma parte.)
    const textoDoEcho: string | undefined = mensagemOriginal?.text;
    if (textoDoEcho) {
      const doisMinutosAtras = new Date(Date.now() - 2 * 60 * 1000).toISOString();
      const { data: respostaNossa, error: erroTexto } = await admin
        .from("chatbot_atendimentos")
        .select("id")
        .eq("account_id", conta.id)
        .eq("instagram_scoped_id", idDoCliente)
        .ilike("resposta_enviada", `%${textoDoEcho.replace(/[\\%_]/g, (c) => `\\${c}`)}%`)
        .gte("criado_em", doisMinutosAtras)
        .limit(1)
        .maybeSingle();
      if (erroTexto) throw erroTexto;
      if (respostaNossa) return;
    }

    // 4) Reserva em andamento com esse cliente: nunca pausa no meio do fluxo.
    const { data: reservaEmAndamento, error: erroReserva } = await admin
      .from("chatbot_conversations")
      .select("id")
      .eq("account_id", conta.id)
      .eq("instagram_scoped_id", idDoCliente)
      .in("fluxo_atual", ["reserva", "alterar_reserva"])
      .gte("atualizado_em", new Date(Date.now() - TIMEOUT_RESERVA_EM_ANDAMENTO_MS).toISOString())
      .limit(1)
      .maybeSingle();
    if (erroReserva) throw erroReserva;
    if (reservaEmAndamento) {
      // Tem gente da equipe na conversa: não manda o lembrete automático de reserva parada.
      await admin
        .from("chatbot_conversations")
        .update({ humano_respondeu_em: new Date().toISOString() })
        .eq("id", reservaEmAndamento.id);
      return;
    }

    const { error: erroPausa } = await admin.from("chatbot_direct_pausas").upsert(
      {
        account_id: conta.id,
        cliente_instagram_scoped_id: idDoCliente,
        pausado_em: new Date().toISOString(),
      },
      { onConflict: "account_id,cliente_instagram_scoped_id" }
    );
    if (erroPausa) throw erroPausa;

    console.log(
      `Bot pausado 24h por resposta manual (conta ${conta.id}, cliente ${idDoCliente}, mid ${midDoEcho ?? "?"})`
    );
  } catch (erro) {
    // Qualquer falha aqui = NÃO pausa. Melhor o bot responder junto com um humano do que travar.
    console.error("Erro ao avaliar echo do Direct — não pausando por segurança:", erro);
  }
}
