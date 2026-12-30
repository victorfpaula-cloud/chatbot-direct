import { criarClienteAdmin } from "@/lib/supabase/admin";
import { buscarPerfilDoCliente, enviarMensagemDirect, mostrarDigitando } from "@/lib/metaMessaging";
import { decidirEResponder, PAUSA_POR_INTERVENCAO_HUMANA_MS, type MidiaRecebida } from "@/lib/respostaAutomatica";
import { registrarAtendimento } from "@/lib/atendimentos";
import { anotandoRespostas } from "@/lib/respostasEnviadas";
import { contaTemIgnorados, usernameEstaIgnorado } from "@/lib/ignorados";
import { encaminharMencaoPraShoppingHub, encaminharMensagemPraShoppingHub } from "@/lib/shoppinghubBridge";
import { identificarAnexo, lerMidia } from "@/lib/midia";

// Atendimento de UMA mensagem do Direct. Usado pelo webhook (na hora) e pelo cron
// (/api/cron/direct), que tenta de novo o que ficou pela metade: enquanto a mensagem está em
// atendimento existe uma linha em chatbot_eventos_direct, apagada quando termina bem.

type Admin = ReturnType<typeof criarClienteAdmin>;

export const MAXIMO_DE_TENTATIVAS = 3;
const MENSAGEM_SEM_TEXTO = "[mensagem sem texto — áudio, imagem, story etc.]";

type ContextoDaFila = { tentativa: number; textoExtraido: string | null };

async function concluirEvento(admin: Admin, messageId: string) {
  const { error } = await admin.from("chatbot_eventos_direct").delete().eq("message_id", messageId);
  if (error) console.error("Falha ao concluir evento do Direct:", error);
}

export async function processarEventoDeMensagem(admin: Admin, evento: any, fila?: ContextoDaFila): Promise<void> {
  const mensagemOriginal = evento?.message;
  const postback = evento?.postback;
  if (!mensagemOriginal && !postback) return;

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

  const { data: conta, error: erroAoBuscarConta } = await admin
    .from("chatbot_accounts")
    .select("id, access_token, instagram_username, page_name, shoppinghub")
    .eq("instagram_user_id", idDaContaRecebendo)
    .eq("active", true)
    .maybeSingle();

  if (erroAoBuscarConta) throw new MensagemNaoRegistrada(erroAoBuscarConta.message);

  if (!fila) {
    const { error: erroAoRegistrar } = await admin
      .from("chatbot_processed_messages")
      .insert({ message_id: idDaMensagem });

    if (erroAoRegistrar) {
      if ((erroAoRegistrar as any).code === "23505") return;
      throw new MensagemNaoRegistrada(erroAoRegistrar.message);
    }
  }

  if (!conta) {
    if (fila) await concluirEvento(admin, idDaMensagem);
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
      if (fila) await concluirEvento(admin, idDaMensagem);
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

    // Alguém da equipe do shopping respondeu à mão há menos de 24h: o bot não fala por cima (igual
    // às outras contas). Erro na consulta conta como "sem pausa".
    const { data: pausa } = await admin
      .from("chatbot_direct_pausas")
      .select("pausado_em")
      .eq("account_id", conta.id)
      .eq("cliente_instagram_scoped_id", idDoCliente)
      .gte("pausado_em", new Date(Date.now() - PAUSA_POR_INTERVENCAO_HUMANA_MS).toISOString())
      .maybeSingle();
    if (pausa) return;

    void mostrarDigitando(conta.access_token, idDoCliente);
    const perfil = await buscarPerfilDoCliente(conta.access_token, idDoCliente);
    const respostaFinal = await encaminharMensagemPraShoppingHub({
      instagramUserId: idDaContaRecebendo,
      contatoId: idDoCliente,
      texto: textoDaMensagem,
      username: perfil.username,
      nome: perfil.nome,
    });

    if (respostaFinal) await enviarMensagemDirect(conta.access_token, idDoCliente, respostaFinal);
    return;
  }

  const anexo = postback || textoDaMensagem ? null : identificarAnexo(mensagemOriginal);

  if (!fila) {
    const { error } = await admin.from("chatbot_eventos_direct").insert({
      message_id: idDaMensagem,
      account_id: conta.id,
      cliente_id: idDoCliente,
      payload: evento,
    });
    // Sem a fila, atende igual: só perde a chance de tentar de novo.
    if (error) console.error("Falha ao guardar evento do Direct na fila:", error);
  }
  const tentativa = fila?.tentativa ?? 1;
  const ultimaTentativa = tentativa >= MAXIMO_DE_TENTATIVAS;

  // Descrição amigável do que o cliente mandou, pra aparecer no histórico de atendimentos — toque
  // num botão (postback) não tem texto de verdade, então usa o título do botão nesse caso.
  let descricaoDaMensagemRecebida = postback
    ? `[botão] ${postback.title ?? postback.payload}`
    : textoDaMensagem ?? MENSAGEM_SEM_TEXTO;

  let midia: MidiaRecebida | undefined;
  let erroDeMidia: unknown = null;
  if (anexo && (await contaRespondeMidia(admin, conta.id))) {
    if (anexo.tipo === "mencao_story") {
      descricaoDaMensagemRecebida = "[marcou a gente no story]";
      midia = { tipo: "mencao_story" };
    } else {
      const rotulo = anexo.tipo === "audio" ? "áudio" : "foto";
      try {
        const leitura = fila?.textoExtraido
          ? ({ situacao: "ok", texto: fila.textoExtraido } as const)
          : await lerMidia(anexo.tipo, anexo.urls);
        if (leitura.situacao === "ok") {
          descricaoDaMensagemRecebida = `[${rotulo}] ${leitura.texto}`;
          if (!fila?.textoExtraido) {
            await admin.from("chatbot_eventos_direct").update({ texto_extraido: leitura.texto }).eq("message_id", idDaMensagem);
          }
          if (anexo.tipo === "audio") mensagem.text = leitura.texto;
          else midia = { tipo: "imagem", descricao: leitura.texto };
        } else if (leitura.situacao === "ilegivel") {
          descricaoDaMensagemRecebida = `[${rotulo}] (não deu para entender)`;
          midia = { tipo: "ilegivel", rotulo };
        }
      } catch (erro) {
        console.error(`Falha ao ler ${rotulo} do Direct (tentativa ${tentativa}):`, erro instanceof Error ? erro.message : erro);
        // Na última tentativa pede pra pessoa escrever, em vez de deixar sem resposta.
        if (ultimaTentativa) midia = { tipo: "ilegivel", rotulo };
        else erroDeMidia = erro;
      }
    }
  }

  // Etapa 6 — fluxo de reserva: checado ANTES de palavra-chave/Gemini dentro de decidirEResponder,
  // porque enquanto alguém está no meio de uma reserva (respondendo data/período/pessoas/
  // WhatsApp/confirmação), toda mensagem nova dessa pessoa precisa ser tratada como resposta da
  // pergunta atual — nunca cair no atendimento normal por engano.
  const respostas: string[] = [];
  const { tipoResposta, respostaResumo, erroOcorrido } = erroDeMidia
    ? { tipoResposta: "sem_resposta" as const, respostaResumo: null, erroOcorrido: erroDeMidia }
    : await anotandoRespostas(respostas, () => decidirEResponder(admin, conta, idDoCliente, { ...mensagem, midia }));

  // Reserva e lead: guarda as mensagens que saíram de verdade, não a descrição do fluxo.
  const vaiPeloFluxo = tipoResposta === "reserva" || tipoResposta === "lead";
  const respostaEnviada = vaiPeloFluxo && respostas.length > 0 ? respostas.join("\n\n") : respostaResumo;

  // Registro no histórico de atendimentos (melhor esforço — nunca atrasa nem derruba o
  // processamento da mensagem de verdade, mesmo se der algum problema aqui). Falha que ainda vai
  // ser tentada de novo não entra: senão a mesma mensagem apareceria duas ou três vezes.
  if (!erroOcorrido || ultimaTentativa) {
    await registrarAtendimento(admin, {
      contaId: conta.id,
      tokenDaConta: conta.access_token,
      idDoCliente,
      mensagemRecebida: descricaoDaMensagemRecebida,
      mensagemRecebidaEm,
      tipoResposta,
      respostaEnviada,
      status: erroOcorrido ? "erro" : tipoResposta === "sem_resposta" ? "sem_resposta" : "respondido",
      erroDetalhe: erroOcorrido ? String((erroOcorrido as any)?.message ?? erroOcorrido) : null,
    });
  }

  if (!erroOcorrido) {
    await concluirEvento(admin, idDaMensagem);
    return;
  }

  console.error(`Erro processando mensagem do Direct (tentativa ${tentativa}):`, erroOcorrido);
  await admin
    .from("chatbot_eventos_direct")
    .update({ ultimo_erro: String((erroOcorrido as any)?.message ?? erroOcorrido).slice(0, 500), atualizado_em: new Date().toISOString() })
    .eq("message_id", idDaMensagem);
}

/** Falhou antes de registrar a mensagem: o webhook devolve erro e a Meta entrega de novo. */
export class MensagemNaoRegistrada extends Error {}

async function contaRespondeMidia(admin: Admin, contaId: string): Promise<boolean> {
  const { data, error } = await admin
    .from("chatbot_account_settings")
    .select("midia_direct_habilitada, chatbot_direct_habilitado, reserva_habilitada")
    .eq("account_id", contaId)
    .maybeSingle();
  if (error || !data) return false;
  return data.midia_direct_habilitada !== false && (data.chatbot_direct_habilitado !== false || Boolean(data.reserva_habilitada));
}

type EventoNaFila = {
  message_id: string;
  cliente_id: string;
  payload: any;
  texto_extraido: string | null;
  tentativas: number;
  ultimo_erro: string | null;
  criado_em: string;
  account_id: string;
};

/** Parte da resposta saiu e o resto não: fica visível no histórico, sem mandar nada de novo. */
async function registrarInterrupcao(admin: Admin, item: EventoNaFila) {
  const { data: conta } = await admin.from("chatbot_accounts").select("access_token").eq("id", item.account_id).maybeSingle();
  if (!conta) return;
  await registrarAtendimento(admin, {
    contaId: item.account_id,
    tokenDaConta: conta.access_token,
    idDoCliente: item.cliente_id,
    mensagemRecebida: item.payload?.message?.text ?? item.payload?.postback?.title ?? item.texto_extraido ?? MENSAGEM_SEM_TEXTO,
    mensagemRecebidaEm: item.criado_em,
    tipoResposta: "sem_resposta",
    respostaEnviada: null,
    status: "erro",
    erroDetalhe: `Atendimento interrompido: o cliente já tinha recebido parte da resposta. ${item.ultimo_erro ?? ""}`.trim(),
  });
}

/** Mensagens que ficaram sem conclusão (servidor caiu, Gemini ou Meta fora do ar). */
export async function reprocessarEventosPendentes(admin: Admin): Promise<{ refeitos: number; jaRespondidos: number }> {
  const { data, error } = await admin
    .from("chatbot_eventos_direct")
    .select("message_id, account_id, cliente_id, payload, texto_extraido, tentativas, ultimo_erro, criado_em")
    .lt("tentativas", MAXIMO_DE_TENTATIVAS)
    .lt("atualizado_em", new Date(Date.now() - 90_000).toISOString())
    .gt("criado_em", new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString())
    .order("criado_em", { ascending: true })
    .limit(12);
  if (error) throw error;

  // Se o bot já falou com o cliente depois dessa mensagem, não repete: melhor perder a segunda
  // tentativa do que responder duas vezes. Conferido para todas ANTES de reenviar qualquer uma.
  let jaRespondidos = 0;
  const porCliente = new Map<string, EventoNaFila[]>();
  for (const item of (data ?? []) as EventoNaFila[]) {
    const { data: envio, error: erroEnvio } = await admin
      .from("chatbot_direct_mids_enviados")
      .select("mid")
      .eq("cliente_id", item.cliente_id)
      .gte("enviado_em", item.criado_em)
      .limit(1)
      .maybeSingle();
    if (erroEnvio) continue;
    if (envio) {
      jaRespondidos++;
      await registrarInterrupcao(admin, item);
      await concluirEvento(admin, item.message_id);
      continue;
    }
    const chave = `${item.account_id}|${item.cliente_id}`;
    porCliente.set(chave, [...(porCliente.get(chave) ?? []), item]);
  }

  let refeitos = 0;
  await Promise.all(
    [...porCliente.values()].map(async (itens) => {
      for (const item of itens) {
        // Só um processo por vez pega cada mensagem.
        const { data: meu } = await admin
          .from("chatbot_eventos_direct")
          .update({ tentativas: item.tentativas + 1, atualizado_em: new Date().toISOString() })
          .eq("message_id", item.message_id)
          .eq("tentativas", item.tentativas)
          .select("message_id");
        if (!meu?.length) continue;
        try {
          await processarEventoDeMensagem(admin, item.payload, {
            tentativa: item.tentativas + 1,
            textoExtraido: item.texto_extraido,
          });
          refeitos++;
        } catch (erro) {
          console.error("Falha ao refazer mensagem do Direct:", erro);
        }
      }
    })
  );
  return { refeitos, jaRespondidos };
}
