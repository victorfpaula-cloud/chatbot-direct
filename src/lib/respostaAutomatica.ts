import { criarClienteAdmin } from "@/lib/supabase/admin";
import { enviarMensagemDirect, buscarPerfilDoCliente, mostrarDigitando } from "@/lib/metaMessaging";
import { gerarRespostaComGemini, detectarReclamacao, type TrocaAnterior } from "@/lib/gemini";
import { montarTextoDaBase, REGRAS_PADRAO, TOM_PADRAO } from "@/lib/baseDoBot";
import { montarInstrucaoDeConversa, semFrasePronta, tomDeVozNaConversa } from "@/lib/conversaNatural";
import { enviarEmailDeReclamacao } from "@/lib/email";
import { montarAvisoDeFechadoAgora, montarInstrucaoDeDiasFechados } from "@/lib/diasFechadosGemini";
import { agoraFormatadoEmSaoPaulo } from "@/lib/datas";
import { duvidaNoMeioDaReserva, mensagemBateComPalavraChaveDeReserva, proximaReservaDoCliente, processarMensagemDeReserva, resumoCurto } from "@/lib/reservas";
import { naoPedeReservaNova, pedeMesa } from "@/lib/entenderReserva";
import { processarMensagemDeLead } from "@/lib/leads";
import { agruparMensagensRapidas } from "@/lib/debounce";
import type { TipoRespostaAtendimento } from "@/lib/atendimentos";

type Admin = ReturnType<typeof criarClienteAdmin>;
type Conta = { id: string; access_token: string; instagram_username: string | null; page_name: string | null };
export type MidiaRecebida =
  | { tipo: "mencao_story" }
  | { tipo: "imagem"; descricao: string }
  | { tipo: "ilegivel"; rotulo: "áudio" | "foto" };
type Mensagem = { text?: string; quick_reply?: { payload: string }; midia?: MidiaRecebida };

// Quanto tempo o bot fica calado numa conversa depois de uma intervenção humana (alguém da
// equipe respondendo manualmente pelo próprio Instagram/Meta Business Suite — pedido do Victor,
// 07/12/2026) — mesma janela de 24h já usada pro mesmo motivo no WhatsApp (ver
// PAUSA_POR_RESPOSTA_MANUAL_MS em api/webhook/whatsapp/route.ts). Passado esse tempo sem nova
// intervenção, o bot volta a responder sozinho, sem precisar de nenhuma ação manual.
const PAUSA_POR_INTERVENCAO_HUMANA_MS = 24 * 60 * 60 * 1000;

/**
 * Quebra a resposta do Gemini nas partes separadas pela linha "---" (ver instrucaoSobreLinks).
 * Sem a linha, devolve a resposta inteira como uma parte só — comportamento de antes.
 */
export function dividirRespostaEmMensagens(texto: string): string[] {
  return texto
    .split(/\n[ \t]*---[ \t]*\n/)
    .map((parte) => parte.trim())
    .filter((parte) => parte.length > 0);
}

/**
 * Envia cada parte como uma mensagem separada, com uma pausa curta entre elas pra conversa ficar
 * natural (e pra a Meta entregar na ordem).
 */
export async function enviarRespostaEmPartes(
  enviarParte: (parte: string) => Promise<unknown>,
  texto: string
): Promise<void> {
  const partes = dividirRespostaEmMensagens(texto);
  for (let i = 0; i < partes.length; i++) {
    if (i > 0) await new Promise((resolve) => setTimeout(resolve, 1200));
    await enviarParte(partes[i]);
  }
}

/**
 * Decide como responder a UMA mensagem recebida (reserva → palavra-chave → Gemini, nessa ordem —
 * ver comentário em processarMensagemDeReserva sobre por que a reserva vem antes) e já dispara o
 * envio de cada uma através de `enviarMensagemDirect`/`enviarMensagemComBotoes`. Compartilhada
 * pelo webhook direto da Meta (src/app/api/webhook/instagram/route.ts) e pela ponte do SendPulse
 * (src/app/api/bridge/sendpulse/route.ts) — o envio de verdade ou a coleta pra ponte é decidida
 * dentro de metaMessaging.ts, não aqui.
 */
export async function decidirEResponder(
  admin: Admin,
  conta: Conta,
  idDoCliente: string,
  mensagem: Mensagem
): Promise<{
  tipoResposta: TipoRespostaAtendimento;
  respostaResumo: string | null;
  erroOcorrido: unknown;
}> {
  const textoDaMensagem = mensagem.text;

  let tipoResposta: TipoRespostaAtendimento = "sem_resposta";
  let respostaResumo: string | null = null;
  let erroOcorrido: unknown = null;

  try {
    // Alguém da equipe respondeu esse cliente manualmente pelo próprio Instagram há menos de 24h
    // (ver registro da pausa no webhook, a partir do evento is_echo sem app_id nosso) — bot fica
    // calado com essa pessoa, ela já está sendo atendida por um humano.
    // Duas travas de segurança: (1) a pausa NUNCA vale no meio de uma reserva em andamento — se a
    // pessoa está respondendo as perguntas do fluxo, o bot continua, e a pausa (que nesse caso só
    // pode ser falso positivo) é descartada; (2) qualquer erro ao consultar a pausa significa
    // "sem pausa" — o bot responde, nunca fica mudo por falha nossa.
    let pausaAtiva = false;
    try {
      const { data: pausa, error: erroPausa } = await admin
        .from("chatbot_direct_pausas")
        .select("pausado_em")
        .eq("account_id", conta.id)
        .eq("cliente_instagram_scoped_id", idDoCliente)
        .maybeSingle();

      if (erroPausa) throw erroPausa;

      if (pausa && Date.now() - new Date(pausa.pausado_em).getTime() < PAUSA_POR_INTERVENCAO_HUMANA_MS) {
        const { data: reservaEmAndamento } = await admin
          .from("chatbot_conversations")
          .select("id")
          .eq("account_id", conta.id)
          .eq("instagram_scoped_id", idDoCliente)
          .in("fluxo_atual", ["reserva", "alterar_reserva"])
          .gte("atualizado_em", new Date(Date.now() - 60 * 60 * 1000).toISOString())
          .limit(1)
          .maybeSingle();

        if (reservaEmAndamento) {
          await admin
            .from("chatbot_direct_pausas")
            .delete()
            .eq("account_id", conta.id)
            .eq("cliente_instagram_scoped_id", idDoCliente);
        } else {
          pausaAtiva = true;
        }
      }
    } catch (erroNaChecagemDePausa) {
      console.error("Falha ao checar pausa do bot — seguindo sem pausa:", erroNaChecagemDePausa);
      pausaAtiva = false;
    }

    // (3) RESERVA SEMPRE PASSA POR CIMA DA PAUSA. A pausa só serve pra calar o Gemini/palavra-chave
    // quando um humano está conversando — mas se a pessoa digitou a palavra de reserva (ou tocou o
    // botão de reserva), ela quer reservar, e o fluxo de reserva responde mesmo com pausa ativa. Se
    // o fluxo tratou a mensagem, a pausa é descartada (a pessoa voltou a falar com o bot). Qualquer
    // outra mensagem de quem está pausado continua sem resposta.
    if (pausaAtiva) {
      const tratadoPelaReservaComPausa = await processarMensagemDeReserva(admin, conta, idDoCliente, mensagem, {
        equipeNaConversa: true,
      });
      if (tratadoPelaReservaComPausa) {
        await admin
          .from("chatbot_direct_pausas")
          .delete()
          .eq("account_id", conta.id)
          .eq("cliente_instagram_scoped_id", idDoCliente);
        return {
          tipoResposta: "reserva",
          respostaResumo: "Tratado pelo fluxo de reserva (a pausa do bot foi ignorada porque a pessoa pediu reserva).",
          erroOcorrido: null,
        };
      }
      return {
        tipoResposta: "sem_resposta",
        respostaResumo: "Bot pausado — intervenção humana recente nessa conversa (resposta manual pelo Instagram).",
        erroOcorrido: null,
      };
    }

    const duvida = await duvidaNoMeioDaReserva(admin, conta.id, idDoCliente, mensagem);
    let duvidaRespondida: string | null = null;
    if (duvida) {
      // Duas perguntas seguidas viram uma resposta só: quem responde é a chamada da mais nova.
      const { texto: perguntas, adiantada } = await agruparJaPensando(admin, conta, idDoCliente, textoDaMensagem!, { noMeioDaReserva: duvida });
      if (perguntas === null) return { tipoResposta, respostaResumo, erroOcorrido };
      mensagem = { ...mensagem, text: perguntas };
      try {
        duvidaRespondida = await responderComGemini(admin, conta, idDoCliente, perguntas, { noMeioDaReserva: duvida, adiantada });
      } catch (erro) {
        console.error("Falha ao responder a dúvida no meio da reserva (a reserva segue):", erro);
      }
    }

    const tratadoPeloFluxoDeReserva = await processarMensagemDeReserva(admin, conta, idDoCliente, mensagem);
    // Mesma posição na fila que a Reserva (antes de palavra-chave/Gemini) — só entra em ação de
    // verdade pra conta com leads_habilitado=true (vertical Imobiliário); pra qualquer outra conta
    // essa função já devolve false na primeira linha, sem nenhum efeito.
    const tratadoPeloFluxoDeLead =
      !tratadoPeloFluxoDeReserva && (await processarMensagemDeLead(admin, conta, idDoCliente, mensagem));

    if (tratadoPeloFluxoDeReserva) {
      tipoResposta = "reserva";
      respostaResumo = "Tratado pelo fluxo de reserva (mensagens configuradas na aba Reserva).";
    } else if (duvidaRespondida) {
      // A reserva terminou enquanto o Gemini respondia: não responde a mesma pergunta duas vezes.
      tipoResposta = "gemini";
      respostaResumo = duvidaRespondida;
    } else if (tratadoPeloFluxoDeLead) {
      tipoResposta = "lead";
      respostaResumo = "Tratado pelo fluxo de qualificação de lead (vertical Imobiliário).";
    } else if (textoDaMensagem) {
      // Chatbot Direct (palavra-chave + Gemini) — chavinha independente da Reserva/Agendamento
      // (ver chatbot_direct_habilitado em /contas): existe conta que contrata só Reserva sem
      // contratar essa parte. Nasce LIGADO (default true na coluna) — sem linha de configuração
      // nenhuma ainda (conta muito nova), `configDirect` vem null e o `!== false` abaixo mantém
      // ligado, igual sempre foi antes dessa chavinha existir.
      const { data: configDirect } = await admin
        .from("chatbot_account_settings")
        .select("chatbot_direct_habilitado")
        .eq("account_id", conta.id)
        .maybeSingle();

      if (configDirect?.chatbot_direct_habilitado === false) {
        tipoResposta = "sem_resposta";
      } else {
        // Espera um pouquinho pra ver se a mesma pessoa vai completar o pensamento numa segunda
        // mensagem antes de responder (reportado em teste real: "Talvez ao invés de 8 pessoas,
        // serão 9" seguido de "Tem problema?" — cada uma respondida separadamente, como perguntas
        // sem relação nenhuma). Um `null` aqui significa que já existe mensagem mais nova da
        // mesma pessoa esperando na fila — quem responde por tudo é aquela chamada, então essa
        // aqui não faz nada.
        const { data: palavrasChave, error: erroAoBuscarPalavrasChave } = await admin
          .from("chatbot_keywords")
          .select("palavra_chave, mensagens, pausa_entre_mensagens_ms")
          .eq("account_id", conta.id)
          .eq("ativo", true)
          .order("created_at", { ascending: true });

        if (erroAoBuscarPalavrasChave) throw erroAoBuscarPalavrasChave;

        const acharPalavraChave = (texto: string) => palavraChaveDoTexto(palavrasChave ?? [], texto);

        const { texto: textoAgrupado, adiantada } = acharPalavraChave(textoDaMensagem)
          ? { texto: await agruparMensagensRapidas(admin, conta.id, idDoCliente, textoDaMensagem), adiantada: undefined }
          : await agruparJaPensando(admin, conta, idDoCliente, textoDaMensagem);

        if (textoAgrupado === null) {
          tipoResposta = "sem_resposta";
        } else {
          const palavraChaveCorrespondente = acharPalavraChave(textoAgrupado);

          if (palavraChaveCorrespondente) {
            const mensagensDaSequencia: string[] = Array.isArray(palavraChaveCorrespondente.mensagens)
              ? palavraChaveCorrespondente.mensagens
              : [];
            const pausaMs = Math.min(palavraChaveCorrespondente.pausa_entre_mensagens_ms ?? 0, 4000);

            for (let i = 0; i < mensagensDaSequencia.length; i++) {
              if (i > 0 && pausaMs > 0) {
                await aguardar(pausaMs);
              }
              await enviarMensagemDirect(conta.access_token, idDoCliente, mensagensDaSequencia[i]);
            }

            tipoResposta = "palavra_chave";
            respostaResumo = mensagensDaSequencia.join(" | ") || null;
          } else {
            const respostaGemini = await responderComGemini(admin, conta, idDoCliente, textoAgrupado, { falharSeVazio: true, adiantada });

            if (respostaGemini) {
              tipoResposta = "gemini";
              respostaResumo = respostaGemini;
            } else {
              tipoResposta = "sem_resposta";
            }
          }
        }
      }
    } else if (mensagem.midia) {
      const resposta = await responderMidia(admin, conta, idDoCliente, mensagem.midia);
      tipoResposta = resposta.tipo;
      respostaResumo = resposta.texto;
    } else {
      tipoResposta = "sem_resposta";
    }
  } catch (erro) {
    erroOcorrido = erro;
  }

  return { tipoResposta, respostaResumo, erroOcorrido };
}

type PalavraChave = { palavra_chave: string | null; mensagens: unknown; pausa_entre_mensagens_ms?: number | null };

/** Palavra-chave só vale pro que a PESSOA escreveu, nunca pra descrição automática de uma foto. */
function palavraChaveDoTexto<P extends PalavraChave>(palavrasChave: P[], texto: string): P | undefined {
  const textoNormalizado = normalizar(texto.split("\n").filter((l) => !l.startsWith(INICIO_DA_FOTO)).join("\n"));
  return palavrasChave.find((pc) =>
    (pc.palavra_chave ?? "")
      .split(",")
      .map((v) => normalizar(v.trim()))
      .some((variacao) => variacao.length > 0 && textoNormalizado.includes(variacao))
  );
}

/** Sem isso o Gemini respondia "fora do meu conhecimento" pra quem falava da própria reserva, e podia dar uma por cancelada. */
function montarInstrucaoSobreReservaFeita(reserva: any, palavraDeReserva: string): string {
  const situacao = reserva
    ? `Este cliente TEM uma reserva confirmada aqui: ${resumoCurto(reserva)}. Só fale dela se ele tocar no assunto.`
    : "Não encontramos reserva confirmada deste cliente por aqui. Se ele disser que já tem, pode ter sido feita de outro jeito ou por outra pessoa: não diga que ela não existe, peça para confirmar com a equipe.";
  const comACasa = "passe o telefone ou WhatsApp da casa que estiver nas informações do negócio e peça para falar com a equipe. ";
  return (
    `${situacao} Você NÃO consegue cancelar, mudar o dia ou o horário, nem avisar a equipe: NUNCA diga que cancelou, mudou, anotou ou avisou alguém. ` +
    (reserva
      ? `Se ele quiser cancelar, ou disser que não vai mais, peça para escrever "cancelar reserva" aqui mesmo e confirmar no botão "Sim, cancelar": o cancelamento é na hora. ` +
        `Para mudar o dia, ele faz outra escrevendo "${palavraDeReserva}" e depois escreve "cancelar reserva" para soltar a antiga. Para mudar o horário ou avisar de atraso, ${comACasa}`
      : `Se ele quiser cancelar, mudar o dia ou avisar de atraso, ${comACasa}`) +
    `Para mudar só o número de pessoas, ele pode escrever "alterar ${palavraDeReserva}" aqui mesmo. Isso NÃO é assunto fora do seu conhecimento.`
  );
}

const INICIO_DA_FOTO = "[O cliente mandou uma foto. Descrição automática do que aparece:";
const INSTRUCAO_SOBRE_FOTO =
  "A mensagem do cliente traz a descrição automática de uma foto que ele mandou. Responda ao que ele provavelmente quer com ela, sem dizer que recebeu uma descrição. Se não der para saber, pergunte de forma curta e simpática como pode ajudar. NUNCA confirme pagamento, pedido ou reserva a partir de uma foto ou comprovante: agradeça e diga que a equipe vai conferir. Não afirme que o produto da foto é da casa se as informações do negócio não confirmarem.";
const AGRADECIMENTOS_DE_STORY = [
  "Obrigado por marcar a gente no seu story! 💛",
  "Adoramos ver a gente no seu story, obrigado pelo carinho! 💛",
  "Que alegria aparecer no seu story, muito obrigado! 💛",
];

/** Foto, menção em story ou mídia que não deu pra entender. Só chega aqui sem pausa ativa e fora
 * do fluxo de reserva (áudio transcrito nem passa por aqui: já virou texto). */
async function responderMidia(
  admin: Admin,
  conta: Conta,
  idDoCliente: string,
  midia: MidiaRecebida
): Promise<{ tipo: TipoRespostaAtendimento; texto: string | null }> {
  const silencio = { tipo: "sem_resposta" as const, texto: null };
  const [{ data: config }, { data: reservaEmAndamento }] = await Promise.all([
    admin.from("chatbot_account_settings").select("chatbot_direct_habilitado").eq("account_id", conta.id).maybeSingle(),
    admin
      .from("chatbot_conversations")
      .select("id")
      .eq("account_id", conta.id)
      .eq("instagram_scoped_id", idDoCliente)
      .gte("atualizado_em", new Date(Date.now() - 60 * 60 * 1000).toISOString())
      .limit(1)
      .maybeSingle(),
  ]);

  if (midia.tipo === "ilegivel") {
    // No meio da reserva também vale: a pessoa pode ter respondido a pergunta por áudio.
    if (config?.chatbot_direct_habilitado === false && !reservaEmAndamento) return silencio;
    if (midia.rotulo === "foto" && reservaEmAndamento) return silencio;
    const texto =
      midia.rotulo === "áudio"
        ? "Não consegui entender o seu áudio por aqui. Pode me escrever, por favor?"
        : "Não consegui abrir a sua foto por aqui. Pode me contar por escrito como posso ajudar?";
    await enviarMensagemDirect(conta.access_token, idDoCliente, texto);
    return { tipo: "midia", texto };
  }

  if (config?.chatbot_direct_habilitado === false || reservaEmAndamento) return silencio;

  if (midia.tipo === "mencao_story") {
    // Quem posta vários stories seguidos recebe um agradecimento só.
    const { data: jaAgradeceu, error } = await admin
      .from("chatbot_atendimentos")
      .select("id")
      .eq("account_id", conta.id)
      .eq("instagram_scoped_id", idDoCliente)
      .eq("tipo_resposta", "midia")
      .in("resposta_enviada", AGRADECIMENTOS_DE_STORY)
      .gte("criado_em", new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString())
      .limit(1)
      .maybeSingle();
    if (error || jaAgradeceu) return silencio;
    const texto = AGRADECIMENTOS_DE_STORY[Math.floor(Math.random() * AGRADECIMENTOS_DE_STORY.length)];
    await enviarMensagemDirect(conta.access_token, idDoCliente, texto);
    return { tipo: "midia", texto };
  }

  // Junta com o que a pessoa escrever logo depois da foto ("quanto custa esse?").
  const { texto, adiantada } = await agruparJaPensando(admin, conta, idDoCliente, `${INICIO_DA_FOTO} ${midia.descricao.replace(/\s+/g, " ")}]`);
  if (texto === null) return silencio;
  const resposta = await responderComGemini(admin, conta, idDoCliente, texto, { falharSeVazio: true, adiantada });
  return resposta ? { tipo: "gemini", texto: resposta } : silencio;
}

/**
 * Espera pra ver se a pessoa completa a mensagem (ver agruparMensagensRapidas) e, enquanto isso, já
 * pede a resposta ao Gemini: antes os 2,5s da espera eram tempo parado. Se chegou outra mensagem, ou
 * se o bot falou com a pessoa nesse meio tempo (o histórico lido no começo ficou velho), a resposta
 * adiantada é descartada e quem chama gera outra.
 */
async function agruparJaPensando(
  admin: Admin,
  conta: Conta,
  idDoCliente: string,
  texto: string,
  opcoes: OpcoesDaResposta = {}
): Promise<{ texto: string | null; adiantada?: Promise<RespostaGerada> }> {
  // 3s de folga: a resposta anterior só entra no histórico um instante depois de enviada.
  const desde = new Date(Date.now() - 3000).toISOString();
  const cancelamento = new AbortController();
  const adiantada = gerarRespostaDaConta(admin, conta, idDoCliente, texto, {
    ...opcoes,
    cancelar: cancelamento.signal,
    aoComecar: () => void mostrarDigitando(conta.access_token, idDoCliente),
  });
  adiantada.catch(() => {}); // o erro de verdade aparece pra quem der await nela

  const agrupado = await agruparMensagensRapidas(admin, conta.id, idDoCliente, texto);
  if (agrupado === texto) {
    const { data: falouAgora, error } = await admin
      .from("chatbot_direct_mids_enviados")
      .select("mid")
      .eq("cliente_id", idDoCliente)
      .gte("enviado_em", desde)
      .limit(1)
      .maybeSingle();
    if (!error && !falouAgora) return { texto: agrupado, adiantada };
  }
  cancelamento.abort();
  return { texto: agrupado };
}

type RespostaGerada = string | null | undefined;
type OpcoesDaResposta = {
  /** A instrução de duvidaNoMeioDaReserva, no lugar das outras sobre reserva. */
  noMeioDaReserva?: string;
  cancelar?: AbortSignal;
  /** Chamado só quando a conta vai mesmo responder, logo antes de pedir ao Gemini. */
  aoComecar?: () => void;
};

/**
 * Exportada (além de usada aqui dentro) pra o webhook do WhatsApp (src/app/api/webhook/whatsapp/
 * route.ts) reaproveitar exatamente a mesma configuração de Gemini/base de conhecimento/Busca ao
 * Vivo de uma conta, sem duplicar essa lógica — pedido explícito do Victor (28/11/2026): WhatsApp
 * usa a MESMA base de conhecimento do Instagram, só um canal a mais. `conta.access_token` não é
 * usado aqui dentro (só pela função que manda a mensagem de volta, que no caso do WhatsApp é
 * outra, enviarMensagemWhatsApp) — pode receber qualquer valor não-vazio.
 */
export async function responderComGemini(
  admin: Admin,
  conta: Conta,
  idDoCliente: string,
  textoDaMensagem: string,
  // `falharSeVazio`: Gemini fora do ar vira erro (a mensagem fica na fila e é tentada de novo).
  // `adiantada`: resposta que já vinha sendo preparada durante a espera (ver agruparJaPensando).
  opcoes: { falharSeVazio?: boolean; noMeioDaReserva?: string; adiantada?: Promise<RespostaGerada> } = {}
): Promise<string | null> {
  const respostaGerada = await (opcoes.adiantada ??
    gerarRespostaDaConta(admin, conta, idDoCliente, textoDaMensagem, { noMeioDaReserva: opcoes.noMeioDaReserva }));

  if (!respostaGerada) {
    if (respostaGerada === null && opcoes.falharSeVazio) throw new Error("Gemini não respondeu a tempo.");
    return null;
  }

  // Checagem extra, em paralelo com o envio: nunca lança erro nem atrasa a resposta.
  const conferindoReclamacao = opcoes.noMeioDaReserva ? null : detectarReclamacao(textoDaMensagem);

  await enviarRespostaEmPartes(
    (parte) => enviarMensagemDirect(conta.access_token, idDoCliente, parte),
    respostaGerada
  );

  // Aguarda aqui (em vez de disparar "solto") porque em ambiente serverless (Vercel) o processo pode
  // ser encerrado assim que a função responder pra Meta, e o e-mail nunca sairia.
  if (await conferindoReclamacao) {
    const perfil = await buscarPerfilDoCliente(conta.access_token, idDoCliente);
    await enviarEmailDeReclamacao({
      contaNome: conta.instagram_username ? `@${conta.instagram_username}` : conta.page_name ?? "conta sem nome",
      clienteNome: perfil.nome,
      clienteUsername: perfil.username,
      mensagemDoCliente: textoDaMensagem,
      respostaEnviada: respostaGerada,
      horario: agoraFormatadoEmSaoPaulo(),
    });
  }

  return respostaGerada;
}

/** Monta o prompt da conta e pede a resposta. `undefined`: conta sem configuração, fica em silêncio. `null`: o Gemini falhou. */
async function gerarRespostaDaConta(
  admin: Admin,
  conta: Conta,
  idDoCliente: string,
  textoDaMensagem: string,
  opcoes: OpcoesDaResposta
): Promise<RespostaGerada> {
  const { data: config, error: erroAoBuscarConfig } = await admin
    .from("chatbot_account_settings")
    .select(
      COLUNAS_PARA_RESPONDER
    )
    .eq("account_id", conta.id)
    .maybeSingle();

  if (erroAoBuscarConfig) throw erroAoBuscarConfig;

  if (!config) {
    // Conta ainda sem configuração de Gemini cadastrada — fica em silêncio.
    return undefined;
  }

  // Cópia interna do site externo da conta (ver buscaAutomatica.ts) — só busca essa tabela extra
  // quando a conta realmente ligou Busca ao Vivo, pra não gastar uma query à toa em toda conta sem
  // isso ativado (a grande maioria). Conteúdo sempre vem de uma sincronização de até 1 dia atrás,
  // NUNCA de um fetch ao vivo no site — ver comentário no cron de ingestão sobre o porquê.
  let conteudoDaBuscaAutomatica: string | null = null;
  if (config.busca_automatica_habilitada) {
    const { data: conteudo } = await admin
      .from("chatbot_busca_automatica_conteudo")
      .select("conteudo")
      .eq("account_id", conta.id)
      .maybeSingle();
    conteudoDaBuscaAutomatica = conteudo?.conteudo ?? null;
  }

  const [historico, ultimaRespostaEm, reservaDoCliente] = await Promise.all([
    buscarHistoricoRecente(admin, conta.id, idDoCliente),
    buscarUltimaRespostaEm(admin, conta.id, idDoCliente),
    palavraDeReservaDaConta(config) && !opcoes.noMeioDaReserva ? proximaReservaDoCliente(admin, conta.id, idDoCliente) : null,
  ]);
  const promptDoSistema = montarPromptDaConta(config, {
    textoDaMensagem, historico, ultimaRespostaEm, reservaDoCliente, conteudoDaBuscaAutomatica, noMeioDaReserva: opcoes.noMeioDaReserva,
  });
  if (!promptDoSistema) return undefined;

  opcoes.aoComecar?.();
  return gerarRespostaComGemini(promptDoSistema, textoDaMensagem, historico, opcoes.cancelar);
}

const COLUNAS_PARA_RESPONDER =
  "tom_de_voz, guardrails, base_ficha, base_conhecimento, palavra_chave_reserva, reserva_habilitada, reserva_modo, reserva_dias_fechados, reserva_horarios, reserva_datas_bloqueadas, busca_automatica_habilitada, cardapio_receitas_habilitado, cardapio_receitas_texto";

function palavraDeReservaDaConta(config: any): string | null {
  if (!config.reserva_habilitada) return null;
  return (config.palavra_chave_reserva ?? "").split(",").map((v: string) => v.trim()).find((v: string) => v.length > 0) ?? null;
}

type DadosDaConversa = {
  textoDaMensagem: string;
  historico: TrocaAnterior[];
  ultimaRespostaEm: Date | null;
  reservaDoCliente?: any;
  conteudoDaBuscaAutomatica?: string | null;
  noMeioDaReserva?: string;
};

/** Tudo que o Gemini recebe antes da conversa. `null`: conta sem nada preenchido. Usado também na tela Testar. */
function montarPromptDaConta(
  config: any,
  { textoDaMensagem, historico, ultimaRespostaEm, reservaDoCliente, conteudoDaBuscaAutomatica, noMeioDaReserva }: DadosDaConversa
): string | null {
  // Chegou até aqui porque processarMensagemDeReserva (chamado ANTES do Gemini, em
  // decidirEResponder) já checou e não bateu a palavra-chave de reserva — ou seja, quem cuida de
  // reserva é aquele fluxo dedicado, nunca o Gemini. Sem essa instrução o Gemini, não sabendo que
  // esse fluxo existe, respondia coisas como "não fazemos reservas por aqui" (reportado em teste
  // real), quando na verdade só falta a pessoa usar a palavra certa pra o fluxo começar.
  const primeiraVariacaoDaPalavraChaveDeReserva = palavraDeReservaDaConta(config);

  // Cardápio e receitas (ingredientes) — pedido do Victor (09/12/2026, Dona Baunilha), AJUSTADO
  // em 09/12/2026 depois de ele ver a primeira versão: pode descrever o produto por completo (as
  // camadas/componentes, tipo "musseline de limão coberto com chantilly e raspas de limão") — a
  // régua não é "só uma lista seca de ingredientes", é não revelar RECEITA (passo a passo de como
  // fazer, proporção/quantidade de cada coisa, marca específica usada). Instrução FIXA, não
  // editável pela conta (por isso não é um campo de texto como guardrails). Só entra no prompt
  // quando a conta ligou a chavinha E preencheu o texto — sem isso, não muda nada do prompt de
  // antes dessa funcionalidade existir.
  const instrucaoSobreCardapioEReceitas =
    config.cardapio_receitas_habilitado && config.cardapio_receitas_texto?.trim()
      ? `Composição de produtos do cardápio (use SOMENTE quando o cliente perguntar o que tem em algum produto específico):\n${config.cardapio_receitas_texto.trim()}\n\nEsta seção VALE ACIMA de qualquer regra geral que proíba falar de receitas (ex: "proibir a revelação de receitas"): descrever a COMPOSIÇÃO de um produto (do que ele é feito, camadas e componentes) NÃO é revelar receita, e é permitido e incentivado. Só continuam proibidos o modo de preparo, as proporções/quantidades e as marcas usadas. Nunca diga que "não posso falar de receitas" quando a pergunta for sobre o que tem num produto — responda descrevendo o produto.\n\nAo responder sobre esses produtos: pode descrever o produto por completo — do que é feito, as camadas/componentes (ex: "mousseline de limão coberto com chantilly e raspas de limão", "calda de frutas vermelhas com frutas frescas") — de um jeito que desperte vontade de experimentar. NUNCA revele a RECEITA: nada de modo de preparo/passo a passo de como é feito, nada de proporção ou quantidade de cada ingrediente, nada de marca específica usada (ex: marca da farinha) — mesmo que o cliente peça isso explicitamente. Se pedirem a receita, modo de preparo ou quantidades, NÃO diga que não pode falar de receitas e NÃO recuse de forma seca: contorne com naturalidade, respondendo pelo produto — descreva a composição, as camadas, os componentes e a experiência (sabor, textura, como chega à mesa), do jeito que um atendente faria numa conversa. Nunca dê receita profunda: nada de passo a passo, técnica, temperatura, tempo, proporção, quantidade, ingrediente exato usado no preparo ou marca.`
      : null;

  const { tom, jargaoProibido } = tomDeVozNaConversa(config.tom_de_voz, historico.map((troca) => troca.respostaEnviada));

  const base = montarTextoDaBase(config.base_ficha, config.base_conhecimento);

  const promptBaseDoSistema = [
    tom ? `Tom de voz a seguir:\n${tom}` : null,
    config.guardrails ? `Regras que você DEVE seguir sempre:\n${semFrasePronta(config.guardrails)}` : null,
    base ? `Informações sobre o negócio:\n${base}` : null,
    conteudoDaBuscaAutomatica
      ? `Informações atualizadas do site oficial (sincronizadas automaticamente uma vez por dia, pode haver pequeno atraso em relação ao site):\n${conteudoDaBuscaAutomatica}`
      : null,
    instrucaoSobreCardapioEReceitas,
  ]
    .filter(Boolean)
    .join("\n\n");

  if (!promptBaseDoSistema) {
    // Conta sem NENHUMA configuração de Gemini preenchida ainda — continua em silêncio, mesmo que
    // reserva esteja ativada (a instrução de reserva abaixo só faz sentido complementando um
    // prompt que a conta já configurou de propósito).
    return null;
  }

  const instrucaoSobreReserva = primeiraVariacaoDaPalavraChaveDeReserva && !noMeioDaReserva
    ? `Reservas NÃO são feitas por você — existe um fluxo automático separado, dedicado só a isso, que começa assim que a pessoa escrever a palavra "${primeiraVariacaoDaPalavraChaveDeReserva}" (ou fizer um pedido claro de reserva). Nunca diga que "não fazemos reservas", que reserva "não é possível por aqui" ou qualquer coisa parecida — se o assunto for reserva, apenas oriente a pessoa a dizer que quer fazer uma reserva (ou usar a palavra "${primeiraVariacaoDaPalavraChaveDeReserva}") para o fluxo de reserva começar. Reserva e mesa NUNCA são assunto fora do seu conhecimento, mesmo que uma regra acima mande não responder sobre isso.`
    : null;

  // Link em mensagem separada — pedido do Victor: colado no meio do texto, o link deixou de ficar
  // clicável (o Instagram não transforma em link quando vem colado no fim de um parágrafo longo).
  // Só usar quando o link fizer sentido de verdade naquele momento; o envio quebra a resposta nessa
  // linha "---" e manda a parte do link sozinha (ver enviarRespostaEmPartes).
  const instrucaoSobreLinks =
    "Quando um link ajudar de verdade naquele momento (não em toda resposta, e sem repetir um que já foi mandado nesta conversa, a não ser que a pessoa peça), faça assim: escreva a resposta normalmente, sem o link no meio dela. Depois, uma linha contendo somente ---. Na linha seguinte, o link sozinho, sem mais nada depois. Nunca use --- para outra coisa.";

  // Dia e hora de AGORA (São Paulo) — sem isso o Gemini não sabe que dia é hoje e respondia "estamos
  // abertos" num domingo em que o horário é diferente (caso Stop Bike). Vale pra todas as contas.
  const instrucaoSobreHorario = montarInstrucaoSobreDiaEHora(new Date());

  // Nunca pode derrubar a resposta ao cliente: qualquer falha aqui só tira essa instrução extra.
  let instrucaoSobreDiasFechados = "";
  let avisoDeFechadoAgora = "";
  try {
    instrucaoSobreDiasFechados = montarInstrucaoDeDiasFechados(config, new Date());
    avisoDeFechadoAgora = montarAvisoDeFechadoAgora(config, new Date());
  } catch (e) {
    console.error("Falha ao montar calendário de fechamentos:", e);
  }

  const instrucaoSobreReservaFeita =
    instrucaoSobreReserva && montarInstrucaoSobreReservaFeita(reservaDoCliente, primeiraVariacaoDaPalavraChaveDeReserva!);

  return [
    promptBaseDoSistema,
    instrucaoSobreHorario,
    instrucaoSobreDiasFechados,
    instrucaoSobreReserva,
    instrucaoSobreReservaFeita,
    noMeioDaReserva,
    instrucaoSobreLinks,
    montarInstrucaoDeConversa(ultimaRespostaEm, jargaoProibido, new Date()),
    textoDaMensagem.includes(INICIO_DA_FOTO) ? INSTRUCAO_SOBRE_FOTO : null,
    avisoDeFechadoAgora, // sempre por último: é o que o Gemini mais respeita
  ]
    .filter(Boolean)
    .join("\n\n");
}

export type RespostaDeTeste = { tipo: "gemini" | "palavra_chave" | "reserva"; mensagens: string[] } | null;

/**
 * Conversa de teste do painel: mesmo prompt e mesma ordem do Direct (reserva, palavra-chave, Gemini),
 * mas não manda nada pra ninguém nem grava. `ficha`: cadastro de cliente novo, que ainda não tem conta.
 */
export async function responderTeste(
  admin: Admin,
  origem: { contaId: string } | { ficha: unknown },
  historico: TrocaAnterior[],
  textoDaMensagem: string
): Promise<RespostaDeTeste> {
  let config: any = { base_ficha: "ficha" in origem ? origem.ficha : {}, tom_de_voz: TOM_PADRAO, guardrails: REGRAS_PADRAO };
  let palavrasChave: PalavraChave[] = [];
  let conteudoDaBuscaAutomatica: string | null = null;
  if ("contaId" in origem) {
    const [settings, palavras, busca] = await Promise.all([
      admin.from("chatbot_account_settings").select(COLUNAS_PARA_RESPONDER).eq("account_id", origem.contaId).maybeSingle(),
      admin.from("chatbot_keywords").select("palavra_chave, mensagens").eq("account_id", origem.contaId).eq("ativo", true).order("created_at", { ascending: true }),
      admin.from("chatbot_busca_automatica_conteudo").select("conteudo").eq("account_id", origem.contaId).maybeSingle(),
    ]);
    if (settings.error ?? palavras.error) throw settings.error ?? palavras.error;
    if (!settings.data) return null;
    config = settings.data;
    palavrasChave = palavras.data ?? [];
    if (config.busca_automatica_habilitada) conteudoDaBuscaAutomatica = busca.data?.conteudo ?? null;

    const pedeReserva = mensagemBateComPalavraChaveDeReserva(config, textoDaMensagem) || (config.reserva_habilitada && pedeMesa(textoDaMensagem));
    if (pedeReserva && !naoPedeReservaNova(textoDaMensagem)) return { tipo: "reserva", mensagens: [] };
  }

  const palavra = palavraChaveDoTexto(palavrasChave, textoDaMensagem);
  if (palavra) return { tipo: "palavra_chave", mensagens: Array.isArray(palavra.mensagens) ? palavra.mensagens.map(String) : [] };

  const prompt = montarPromptDaConta(config, {
    textoDaMensagem, historico, conteudoDaBuscaAutomatica, ultimaRespostaEm: historico.length > 0 ? new Date() : null,
  });
  if (!prompt) return null;
  const resposta = await gerarRespostaComGemini(prompt, textoDaMensagem, historico);
  if (!resposta) throw new Error("O Gemini não respondeu.");
  return { tipo: "gemini", mensagens: dividirRespostaEmMensagens(resposta) };
}

// Quantas trocas anteriores entram no histórico mandado pro Gemini — curto de propósito: o
// suficiente pra não repetir saudação/despedida nem perder o fio da conversa, sem inflar toda
// chamada com uma conversa inteira (custo e tempo de resposta sobem à toa, e conversa muito velha
// raramente importa pra responder a mensagem de agora).
const LIMITE_DO_HISTORICO = 10;

/**
 * Busca as últimas trocas de verdade (mensagem do cliente + resposta enviada) dessa pessoa com
 * essa conta, mais antiga primeiro — vira o "histórico" que o Gemini recebe junto com a mensagem
 * atual (ver gerarRespostaComGemini em gemini.ts). Pega de QUALQUER tipo de resposta (reserva,
 * palavra-chave, Gemini), não só Gemini: tudo que a pessoa já trocou com o bot é contexto válido
 * pra conversa continuar fazendo sentido. Descarta mensagem sem texto de verdade (áudio, imagem,
 * reação — vira "[mensagem sem texto...]", nada útil de passar pro Gemini) e linha sem resposta
 * enviada (não tem o que formar uma troca de duas pontas).
 */
async function buscarHistoricoRecente(admin: Admin, contaId: string, idDoCliente: string): Promise<TrocaAnterior[]> {
  const { data, error } = await admin
    .from("chatbot_atendimentos")
    .select("mensagem_recebida, resposta_enviada")
    .eq("account_id", contaId)
    .eq("instagram_scoped_id", idDoCliente)
    .not("resposta_enviada", "is", null)
    .not("mensagem_recebida", "ilike", "%sem texto%")
    // Reserva/lead ficam de fora: são perguntas com botões ("Hoje, Amanhã ou Outro dia?") que o
    // Gemini repetiria no meio da conversa, e as linhas de antes de 25/12/2026 só têm uma descrição
    // genérica ("Tratado pelo fluxo de reserva..."), nunca o que foi dito.
    .neq("tipo_resposta", "reserva")
    .neq("tipo_resposta", "lead")
    .order("criado_em", { ascending: false })
    .limit(LIMITE_DO_HISTORICO);

  if (error) {
    console.error("Falha ao buscar histórico recente pro Gemini (segue sem histórico):", error);
    return [];
  }

  return (data ?? [])
    .reverse()
    .map((linha) => ({ mensagemDoCliente: linha.mensagem_recebida, respostaEnviada: linha.resposta_enviada as string }));
}

/** Quando a casa falou com a pessoa pela última vez, contando a reserva (que não entra no histórico). */
async function buscarUltimaRespostaEm(admin: Admin, contaId: string, idDoCliente: string): Promise<Date | null> {
  const { data } = await admin
    .from("chatbot_atendimentos")
    .select("criado_em")
    .eq("account_id", contaId)
    .eq("instagram_scoped_id", idDoCliente)
    .not("resposta_enviada", "is", null)
    .order("criado_em", { ascending: false })
    .limit(1)
    .maybeSingle();
  return data?.criado_em ? new Date(data.criado_em) : null;
}

function normalizar(texto: string): string {
  return texto
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "");
}

function aguardar(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}


/** Texto fixo que diz ao Gemini que dia/hora é agora e como responder sobre horário de funcionamento. */
export function montarInstrucaoSobreDiaEHora(agora: Date): string {
  const partes = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    weekday: "long",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(agora);
  return `AGORA: ${partes} (horário de São Paulo). Quando a pessoa perguntar se está aberto, que horas abre/fecha ou sobre o horário de funcionamento, SEMPRE confira o dia da semana de hoje (ou do dia que ela perguntou) na base de conhecimento: cada dia pode ter um horário diferente (ex: domingo costuma ser diferente). Informe o horário exato DAQUELE dia e diga claramente se hoje abre, já fechou ou não abre. Nunca responda "estamos abertos" sem ter conferido o dia da semana e a hora de agora. Se for domingo (ou outro dia com horário especial), diga o horário específico desse dia.`;
}
