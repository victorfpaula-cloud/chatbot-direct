import { NextRequest, NextResponse } from "next/server";
import { criarClienteAdmin } from "@/lib/supabase/admin";
import { assinaturaValida, buscarPerfilDoCliente, enviarMensagemDirect } from "@/lib/metaMessaging";
import { decidirEResponder } from "@/lib/respostaAutomatica";
import { registrarAtendimento } from "@/lib/atendimentos";
import { contaTemIgnorados, usernameEstaIgnorado } from "@/lib/ignorados";
import { encaminharMencaoPraShoppingHub, encaminharMensagemPraShoppingHub } from "@/lib/shoppinghubBridge";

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

  for (const entrada of entradas) {
    const eventosDeMensagem: any[] = Array.isArray(entrada?.messaging) ? entrada.messaging : [];

    for (const evento of eventosDeMensagem) {
      try {
        await processarEventoDeMensagem(admin, evento);
      } catch (erro) {
        console.error("Erro processando evento de mensagem do Direct:", erro);
      }
    }
  }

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
    if (reservaEmAndamento) return;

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

async function processarEventoDeMensagem(admin: ReturnType<typeof criarClienteAdmin>, evento: any) {
  const mensagemOriginal = evento?.message;
  const postback = evento?.postback;

  if (mensagemOriginal?.is_echo) {
    await processarEcoDeMensagem(admin, evento);
    return;
  }

  if (!mensagemOriginal && !postback) {
    return;
  }

  // Reação de emoji a um Story (❤️, 😮, 😂 etc. pelo seletor de reações rápidas, sem digitar nada)
  // chega da Meta como uma message NORMAL, com reply_to.story preenchido e o `text` sendo só o
  // emoji — não dá pra distinguir isso de "mensagem de verdade" só pelo texto estar vazio, porque
  // aqui ele vem preenchido. Diferente de uma resposta de TEXTO a um story (ex: cliente responde
  // "Que delícia!" no story) — isso também tem reply_to.story, mas o texto tem palavra de
  // verdade, então continua caindo no fluxo normal (reserva/palavra-chave/Gemini) como deveria.
  // Pedido do Victor: instrução no Gemini pra ignorar emoji não bastava, porque isso aqui nem
  // chega a entrar no Gemini de propósito — só filtra ANTES, igual o is_echo acima.
  const ehReacaoDeEmojiAoStory =
    Boolean(mensagemOriginal?.reply_to?.story) &&
    typeof mensagemOriginal?.text === "string" &&
    mensagemOriginal.text.length > 0 &&
    !/[\p{L}\p{N}]/u.test(mensagemOriginal.text);

  if (ehReacaoDeEmojiAoStory) {
    return;
  }

  // Toque num botão do novo formato (Button Template, usado no fluxo de reserva) chega como um
  // evento "postback", NÃO como "message" — é um formato totalmente diferente da Meta. Normaliza
  // aqui pro mesmo formato que o resto do código já entende (`quick_reply.payload`), então nada
  // mais precisa saber se foi um toque de botão ou uma resposta digitada.
  //
  // `text` aqui recebe o TÍTULO do botão, não só o payload — investigado depois de ver vários
  // "[botão] Reserva de Mesas" / "Aniversariante do Mês" / "Rodízio - Informações" etc. chegando
  // sem nenhuma resposta (tabela chatbot_atendimentos, status sem_resposta): são os Ice
  // Breakers/menu configurados direto no Instagram, não os botões que O NOSSO fluxo de reserva
  // manda — chegam como postback com um payload que a gente não reconhece. Sem o texto, a
  // checagem de palavra-chave de reserva (bateuPalavraChave, em processarMensagemDeReserva) e o
  // caminho de palavra-chave/Gemini (em decidirEResponder) exigem `mensagem.text`, então o toque
  // caía direto no "sem_resposta" final, mudo. Passando o título como texto, um toque em "Reserva
  // de Mesas" passa a valer como se a pessoa tivesse digitado isso — dispara a palavra-chave de
  // reserva normalmente (ou cai no Gemini, se não bater nenhuma). Não afeta os botões DO nosso
  // fluxo (Hoje/Amanhã/Sim/Não etc.): todo `interpretar*` já confere o payload ANTES do texto
  // (RESERVA_DATA_HOJE etc. sempre ganham), então ter o texto preenchido em paralelo não muda nada
  // pra quem já está no meio de uma reserva — só ajuda quem clicou um botão que não bate com nada.
  const mensagem: { text?: string; quick_reply?: { payload: string } } = postback
    ? { quick_reply: { payload: postback.payload }, text: postback.title || undefined }
    : mensagemOriginal;

  const idDaMensagem: string | undefined = postback
    ? postback.mid ?? `postback_${evento?.sender?.id}_${evento?.timestamp}_${postback.payload}`
    : mensagemOriginal?.mid;
  const idDoCliente: string | undefined = evento?.sender?.id;
  const idDaContaRecebendo: string | undefined = evento?.recipient?.id;
  const textoDaMensagem: string | undefined = mensagem.text;
  // A Meta manda o horário de verdade (epoch em ms) em todo evento de messaging — usa ele como
  // "quando a mensagem chegou"; `new Date()` aqui só é um fallback (nunca deveria faltar na
  // prática) pra não deixar a coluna nula à toa.
  const mensagemRecebidaEm: string = evento?.timestamp
    ? new Date(Number(evento.timestamp)).toISOString()
    : new Date().toISOString();

  if (!idDaMensagem || !idDoCliente || !idDaContaRecebendo) {
    return;
  }

  const { error: erroAoRegistrar } = await admin
    .from("chatbot_processed_messages")
    .insert({ message_id: idDaMensagem });

  if (erroAoRegistrar) {
    if ((erroAoRegistrar as any).code === "23505") return;
    throw erroAoRegistrar;
  }

  const { data: conta, error: erroAoBuscarConta } = await admin
    .from("chatbot_accounts")
    .select("id, access_token, instagram_username, page_name, shoppinghub")
    .eq("instagram_user_id", idDaContaRecebendo)
    .eq("active", true)
    .maybeSingle();

  if (erroAoBuscarConta) throw erroAoBuscarConta;

  if (!conta) {
    console.warn(
      `Mensagem recebida pra uma conta ainda não conectada no sistema (instagram_user_id=${idDaContaRecebendo}).`
    );
    return;
  }

  // @usuário na lista de ignorados dessa conta (ex.: o próprio dono) — ignora completamente, sem
  // responder e sem registrar em chatbot_atendimentos (ver src/app/contas/[id]/ignorados). Só
  // busca o perfil na Graph API (custa uma chamada extra) se a conta tiver algum @usuário
  // cadastrado pra ignorar — a maioria não tem, então a maioria das mensagens não paga esse custo.
  if (await contaTemIgnorados(admin, conta.id)) {
    const perfil = await buscarPerfilDoCliente(conta.access_token, idDoCliente);
    if (await usernameEstaIgnorado(admin, conta.id, perfil.username)) {
      return;
    }
  }

  // Conta marcada como "do ShoppingHub" (ver coluna `shoppinghub` em chatbot_accounts) — não usa
  // NADA da lógica local (reserva/palavra-chave/Gemini própria, nem o histórico de
  // chatbot_atendimentos): só repassa pro ShoppingHub decidir, e manda a resposta (ou processa a
  // menção) com o token desta conta. Ver src/lib/shoppinghubBridge.ts.
  if (conta.shoppinghub) {
    const anexos: any[] = Array.isArray(mensagemOriginal?.attachments) ? mensagemOriginal.attachments : [];
    const mencaoDeStory = anexos.find((anexo) => anexo?.type === "story_mention");

    if (mencaoDeStory?.payload?.url) {
      const perfil = await buscarPerfilDoCliente(conta.access_token, idDoCliente);
      if (!perfil.username) {
        console.warn(`Menção de Story (ShoppingHub) sem @usuário resolvido (IGSID=${idDoCliente}) — descartada.`);
        return;
      }
      await encaminharMencaoPraShoppingHub({
        instagramUserId: idDaContaRecebendo,
        instagramScopedId: idDoCliente,
        username: perfil.username,
        url: mencaoDeStory.payload.url,
        mid: idDaMensagem,
      });
      return;
    }

    if (!textoDaMensagem) {
      return;
    }

    const perfil = await buscarPerfilDoCliente(conta.access_token, idDoCliente);
    const respostaFinal = await encaminharMensagemPraShoppingHub({
      instagramUserId: idDaContaRecebendo,
      contatoId: idDoCliente,
      texto: textoDaMensagem,
      username: perfil.username,
      nome: perfil.nome,
    });

    await enviarMensagemDirect(conta.access_token, idDoCliente, respostaFinal);
    return;
  }

  // Descrição amigável do que o cliente mandou, pra aparecer no histórico de atendimentos — toque
  // num botão (postback) não tem texto de verdade, então usa o título do botão nesse caso.
  const descricaoDaMensagemRecebida = postback
    ? `[botão] ${postback.title ?? postback.payload}`
    : textoDaMensagem ?? "[mensagem sem texto — áudio, imagem, story etc.]";

  // Etapa 6 — fluxo de reserva: checado ANTES de palavra-chave/Gemini dentro de decidirEResponder,
  // porque enquanto alguém está no meio de uma reserva (respondendo data/período/pessoas/
  // WhatsApp/confirmação), toda mensagem nova dessa pessoa precisa ser tratada como resposta da
  // pergunta atual — nunca cair no atendimento normal por engano.
  const { tipoResposta, respostaResumo, erroOcorrido } = await decidirEResponder(
    admin,
    conta,
    idDoCliente,
    mensagem
  );

  // Registro no histórico de atendimentos (melhor esforço — nunca atrasa nem derruba o
  // processamento da mensagem de verdade, mesmo se der algum problema aqui).
  await registrarAtendimento(admin, {
    contaId: conta.id,
    tokenDaConta: conta.access_token,
    idDoCliente,
    mensagemRecebida: descricaoDaMensagemRecebida,
    mensagemRecebidaEm,
    tipoResposta,
    respostaEnviada: respostaResumo,
    status: erroOcorrido ? "erro" : tipoResposta === "sem_resposta" ? "sem_resposta" : "respondido",
    erroDetalhe: erroOcorrido ? String((erroOcorrido as any)?.message ?? erroOcorrido) : null,
  });

  if (erroOcorrido) {
    console.error("Erro processando evento de mensagem do Direct:", erroOcorrido);
  }
}
