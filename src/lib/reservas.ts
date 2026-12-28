import { criarClienteAdmin } from "@/lib/supabase/admin";
import {
  buscarPerfilDoCliente,
  enviarMensagemDirect,
  enviarMensagemComBotoes,
} from "@/lib/metaMessaging";
import { diaDaSemanaDe, hojeEmSaoPauloISO, nomeDoDia, NOMES_DOS_DIAS, somarDiasISO } from "@/lib/datas";
import {
  corrigirReserva,
  ehPergunta,
  entenderPedido,
  entenderQuantidade,
  entenderResposta,
  ETAPAS_DA_DATA,
  falaDePreco,
  naoPedeReservaNova,
  pedeCancelamento,
  pedeMesa,
  perguntaDaReservaFeita,
  perguntaSeDa,
  respondeCancelamento,
  soPedeReserva,
  type PedidoEntendido,
} from "@/lib/entenderReserva";
import { adicionarLinhaNaPlanilha } from "@/lib/googleSheets";
import { encerrarEspera, entrarNaListaDeEspera, interpretarRespostaDaEspera } from "@/lib/listaDeEspera";
import { notificarNovaReserva, notificarLotacaoAtingida, notificarLotacaoParcial } from "@/lib/notificacoesAdmin";
import { notificarReservaCancelada } from "@/lib/webPush";

// Etapa 6 — fluxo de reserva com estado: a conta responde normal (palavra-chave, Gemini) até
// alguém escrever a palavra-chave configurada em `palavra_chave_reserva`. Daí em diante, cada
// mensagem nova dessa pessoa é tratada como resposta da pergunta atual (nunca cai em
// palavra-chave/Gemini até o fluxo terminar) — o estado de "em que pergunta a pessoa está" fica
// guardado em `chatbot_conversations`, e a reserva confirmada vira uma linha em
// `chatbot_reservations` + uma linha na planilha do Google.
//
// Todas as mensagens fixas do fluxo (saudação inicial e as perguntas de cada etapa, além das
// mensagens de reserva confirmada/recusada) podem ser personalizadas por conta em
// `chatbot_account_settings` (campos `reserva_msg_*`) — se a conta não configurou nada, cai no
// texto padrão de sempre (mesmo comportamento de antes dessa personalização existir).

type Admin = ReturnType<typeof criarClienteAdmin>;
type Conta = { id: string; access_token: string };

const RESERVA_DATA_HOJE = "RESERVA_DATA_HOJE";
const RESERVA_DATA_AMANHA = "RESERVA_DATA_AMANHA";
const RESERVA_DATA_OUTRO = "RESERVA_DATA_OUTRO";
/** Botão com uma data certa: RESERVA_DIA_2026-12-26. */
const RESERVA_DIA = "RESERVA_DIA_";
const RESERVA_DATA_CERTA = "RESERVA_DATA_CERTA";
const RESERVA_PERIODO_ALMOCO = "RESERVA_PERIODO_ALMOCO";
const RESERVA_PERIODO_JANTAR = "RESERVA_PERIODO_JANTAR";
const RESERVA_CONFIRMAR_SIM = "RESERVA_CONFIRMAR_SIM";
const RESERVA_CONFIRMAR_NAO = "RESERVA_CONFIRMAR_NAO";
const RESERVA_ESPERA_SIM = "RESERVA_ESPERA_SIM";
const RESERVA_ESPERA_NAO = "RESERVA_ESPERA_NAO";
/** Estes levam o id da reserva no fim: o botão vale tocado a qualquer hora e nunca cancela outra. */
const RESERVA_CANCELAR = "RESERVA_CANCELAR_";
const CANCELAR_SIM = `${RESERVA_CANCELAR}SIM_`;
const CANCELAR_NAO = `${RESERVA_CANCELAR}NAO_`;
const CANCELAR_QUAL = `${RESERVA_CANCELAR}QUAL_`;

function ehBotaoDaReserva(payload: string | undefined): payload is string {
  return Boolean(payload?.startsWith("RESERVA_"));
}

const BOTOES_DE_CONFIRMACAO = [
  { titulo: "Sim, confirmar", payload: RESERVA_CONFIRMAR_SIM },
  { titulo: "Não, cancelar", payload: RESERVA_CONFIRMAR_NAO },
];

/** Reserva pra mais longe que isso é rara e quase sempre engano: o bot confere o dia antes. */
const DIAS_SEM_CONFERIR = 30;

// Modo "horário livre" (pedido do Victor, 19/10/2026 — primeiro cliente com essas regras: aceita
// reserva pro mesmo dia até mais tarde, e quem reserva digita o horário, não escolhe só Almoço ou
// Jantar). Mesmo formato de HorarioDoDia em src/lib/agendamentos.ts — duplicado aqui de propósito
// (não importado de lá) pra não criar import circular (agendamentos.ts já importa DESTE arquivo).
// Exportado (junto com os helpers abaixo) pra ser reaproveitado pelas rotas da reserva externa
// (/api/r/[slug]/disponibilidade e /reservar) — a MESMA validação de janela/horário vale nos dois
// canais, sem duplicar a lógica numa segunda cópia que poderia um dia divergir da primeira.
export type JanelaHorarioDoDia = { dia: number; ativo: boolean; inicio: string; fim: string };

export function minutosDoDia(horaMinuto: string): number {
  const [h, m] = horaMinuto.split(":").map((v) => parseInt(v, 10));
  return h * 60 + m;
}

/** Janela configurada (reserva_horarios) pro dia da semana de `dataISO` — null se não tiver
 * nenhuma configuração salva ainda, ou se esse dia da semana estiver desativado. */
export function janelaDoDiaDaSemana(
  horarios: JanelaHorarioDoDia[] | null | undefined,
  dataISO: string
): JanelaHorarioDoDia | null {
  if (!Array.isArray(horarios) || horarios.length === 0) return null;
  const [ano, mes, dia] = dataISO.split("-").map((v) => parseInt(v, 10));
  const diaDaSemana = new Date(Date.UTC(ano, mes - 1, dia)).getUTCDay();
  const janela = horarios.find((h) => h.dia === diaDaSemana);
  return janela && janela.ativo ? janela : null;
}

/**
 * Dia da semana sem reserva nenhuma (ex: Bar do Rodi, fechado todo domingo) — pedido do Victor
 * (01/12/2026): no modo "Por período" o calendário aceitava qualquer dia da semana, mesmo
 * configurado como fechado, porque só o modo "Por horário livre" olhava pra isso (ver
 * janelaDoDiaDaSemana acima, que usa `reserva_horarios`). De propósito uma coluna SEPARADA
 * (`reserva_dias_fechados`, só números de 0 a 6) em vez de reaproveitar `reserva_horarios`: essa
 * já vinha com um valor padrão (seg-sex ativo, fim de semana não) usado só pra desenhar o editor
 * de "Horário de funcionamento" na tela — várias contas no modo "Por período" (ex: Único) têm esse
 * valor salvo sem nunca terem mexido nele de propósito. Se o modo "Por período" passasse a olhar
 * pra `reserva_horarios` também, essas contas teriam fim de semana bloqueado do nada. Nasce vazia
 * (nenhum dia fechado) pra toda conta — zero mudança de comportamento até alguém preencher.
 */
export function diaDaSemanaFechado(diasFechados: number[] | null | undefined, dataISO: string): boolean {
  if (!Array.isArray(diasFechados) || diasFechados.length === 0) return false;
  const [ano, mes, dia] = dataISO.split("-").map((v) => parseInt(v, 10));
  const diaDaSemana = new Date(Date.UTC(ano, mes - 1, dia)).getUTCDay();
  return diasFechados.includes(diaDaSemana);
}

/** Dia da semana em que a casa não recebe reserva. No modo "Por horário livre" quem decide é
 * `reserva_horarios`; no modo "Por período", `reserva_dias_fechados`. */
function diaFechado(config: any, dataISO: string): boolean {
  if (config?.reserva_modo === "horario") return !janelaDoDiaDaSemana(config.reserva_horarios, dataISO);
  return diaDaSemanaFechado(config?.reserva_dias_fechados, dataISO);
}

/** Dia da semana fechado ou data bloqueada na configuração. */
export function casaFechadaNoDia(config: any, dataISO: string): boolean {
  return estaBloqueada(dataISO, config?.reserva_datas_bloqueadas) || diaFechado(config, dataISO);
}

/** Entende um horário digitado livre (ex: "20h", "20:00", "20h30", "8:30") — sempre 24h, nunca
 * pede pra especificar manhã/tarde/noite (a janela configurada já deixa isso implícito: ninguém
 * configura janela de reserva de madrugada). `null` se não conseguir reconhecer nada parecido com
 * um horário. */
export function parseHorarioLivre(texto: string): { h: number; m: number } | null {
  const match = texto.match(/(\d{1,2})[h:]?(\d{2})?/);
  if (!match) return null;

  const h = parseInt(match[1], 10);
  const m = match[2] ? parseInt(match[2], 10) : 0;
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;

  return { h, m };
}

export function formatarHoraMinuto(h: number, m: number): string {
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

// Se o cliente sumir no meio do fluxo (não responde mais) e voltar dias depois falando de outra
// coisa, sem isso ele ficaria PRA SEMPRE preso no fluxo de reserva — toda mensagem nova dele seria
// interpretada como resposta da pergunta parada (data/período/etc.), o bot nunca mais cairia em
// palavra-chave normal nem no Gemini pra essa pessoa. Passado esse tempo sem nenhuma resposta,
// trata como abandonada: apaga o estado e deixa a mensagem nova seguir pro caminho normal.
const TIMEOUT_CONVERSA_ABANDONADA_MS = 60 * 60 * 1000;

// Vai junto do pedido repetido: dá pra sair da reserva a qualquer momento (ver `ehPedidoDeCancelamento`).
const SUGESTAO_DE_CANCELAR = ' Se mudou de ideia, digite "cancelar".';
const COMO_CANCELAR = 'escreva "cancelar reserva"';
/** Como o cliente aparece no log da equipe quando ele mesmo muda ou cancela. */
const AUTOR_CLIENTE = "Cliente, pelo Direct";
const SO_MUDA_PESSOAS = `Por aqui eu só consigo mudar o número de pessoas. Pra outro dia ou horário, faça uma reserva nova e depois ${COMO_CANCELAR} pra soltar essa. Pra deixar como está, digite "sair".`;

// Palavras que, junto com a palavra-chave de reserva (ex: "reserva"), indicam que a pessoa já TEM
// uma reserva e quer mexer nela — não fazer uma nova. Usado só como ponto de partida (a conta pode
// personalizar em `palavra_chave_alterar_reserva`); precisa bater ISSO **e** a palavra-chave normal
// de reserva pra não confundir com "quero fazer uma reserva".
const PALAVRAS_ALTERACAO_PADRAO = "mudar,alterar,trocar,editar,aumentar,diminuir,adicionar,remover";

// Só dá pra mudar a QUANTIDADE de pessoas, nunca a data (reportado como decisão de negócio: se a
// pessoa quiser outro dia, tem que fazer uma reserva nova) — e só até um horário de corte no dia da
// própria reserva (depois disso, ela avisa a equipe direto na chegada).

/**
 * Mesma checagem de palavra-chave de `processarMensagemDeReserva` (linhas abaixo), exportada à
 * parte pro webhook do WhatsApp (28/11/2026) — lá a reserva não roda o fluxo com estado de
 * perguntas (não dá pra manter dois fluxos em paralelo, ver decisão com o Victor): só detecta a
 * intenção e manda o link externo de reserva (`/r/[slug]`) em vez de começar a conversa guiada.
 */
export function mensagemBateComPalavraChaveDeReserva(
  config: { palavra_chave_reserva?: string | null; reserva_habilitada?: boolean | null } | null | undefined,
  textoDaMensagem: string | null | undefined
): boolean {
  return (
    Boolean(config?.reserva_habilitada && textoDaMensagem) &&
    variacoes(config?.palavra_chave_reserva).some((v) => normalizar(textoDaMensagem!).includes(v))
  );
}

/** "reserva, reservar" → cada variação separada, sem acento. */
function variacoes(texto: string | null | undefined): string[] {
  return (texto ?? "").split(",").map((v) => normalizar(v.trim())).filter(Boolean);
}

/**
 * Ponto de entrada, chamado pelo webhook ANTES da checagem de palavra-chave comum. Devolve
 * `true` quando tratou a mensagem (o webhook para por ali), `false` quando não tem nada a ver
 * com reserva (o webhook segue pro caminho normal de palavra-chave/Gemini).
 *
 * `equipeNaConversa`: alguém da casa respondeu há pouco. Um "sim" ou um "cancelar" solto é pra essa
 * pessoa, não pro bot.
 */
export async function processarMensagemDeReserva(
  admin: Admin,
  conta: Conta,
  idDoCliente: string,
  mensagem: any,
  { equipeNaConversa = false }: { equipeNaConversa?: boolean } = {}
): Promise<boolean> {
  let textoDaMensagem: string | undefined =
    typeof mensagem?.text === "string" ? mensagem.text : undefined;
  const payloadDoBotao: string | undefined = mensagem?.quick_reply?.payload;

  const [{ data: config, error: erroAoBuscarConfig }, { data: conversaEncontrada, error: erroAoBuscarConversa }] =
    await Promise.all([
      buscarConfig(admin, conta.id),
      admin
        .from("chatbot_conversations")
        .select("id, fluxo_atual, etapa_atual, dados_coletados, atualizado_em")
        .eq("account_id", conta.id)
        .eq("instagram_scoped_id", idDoCliente)
        .in("fluxo_atual", ["reserva", "alterar_reserva", "cancelar_reserva"])
        .maybeSingle(),
    ]);

  if (erroAoBuscarConfig) throw erroAoBuscarConfig;
  if (erroAoBuscarConversa) throw erroAoBuscarConversa;

  let conversa = conversaEncontrada;
  if (conversa && Date.now() - new Date(conversa.atualizado_em).getTime() > TIMEOUT_CONVERSA_ABANDONADA_MS) {
    // "Sim, confirmar" tocado 2 horas depois ainda é um sim, desde que o dia ainda dê.
    const { data_reserva: data, periodo } = conversa.dados_coletados ?? {};
    const vale = ehBotaoDaReserva(payloadDoBotao) && (!data || dataAindaAceitaReserva(config, data, periodo));
    if (!vale) {
      await encerrarConversa(admin, conversa.id);
      conversa = null;
    }
  }

  const cancelando = conversa?.fluxo_atual === "cancelar_reserva" ? conversa : null;
  // Só o que foi digitado responde à pergunta: "Sim, confirmar", de um botão antigo, não é "sim, cancele".
  const escolha = payloadDoBotao?.startsWith(RESERVA_CANCELAR)
    ? payloadDoBotao
    : cancelando && !payloadDoBotao && !equipeNaConversa && botaoEquivalente(cancelando, textoDaMensagem);
  if (escolha) {
    const perguntou = await responderCancelamento(admin, conta, idDoCliente, config, escolha, Boolean(conversa && !cancelando));
    // Só no fim: se algo falhar no meio, o "sim" tentado de novo ainda sabe de qual reserva se fala.
    if (cancelando && !perguntou) await encerrarConversa(admin, cancelando.id);
    return true;
  }
  if (cancelando) {
    // Mudou de assunto: daqui pra frente só o botão cancela, nunca um "sim" dado a outra pergunta.
    if (textoDaMensagem) await encerrarConversa(admin, cancelando.id);
    conversa = null;
  }

  if (!conversa && config?.reserva_habilitada && ehBotaoDaReserva(payloadDoBotao)) {
    return responderBotaoSemConversa(admin, conta, idDoCliente, config, payloadDoBotao);
  }

  // Fora de uma reserva, "resevar" vale como "reservar". Com a equipe na conversa, só a palavra exata chama o bot.
  const semNadaEmAndamento = !conversa && !equipeNaConversa;
  if (semNadaEmAndamento && textoDaMensagem) textoDaMensagem = corrigirReserva(textoDaMensagem);

  // `reserva_habilitada` é o interruptor geral da função (botão "Ativar/Desativar reservas" em
  // /contas): desligada, a palavra-chave que ficou configurada de antes não abre reserva nenhuma.
  const bateuPalavraChave = mensagemBateComPalavraChaveDeReserva(config, textoDaMensagem);

  // Intenção de ALTERAR uma reserva já existente (ex: "quero mudar minha reserva pra 9 pessoas") —
  // precisa bater a palavra-chave de reserva E uma palavra de alteração ao mesmo tempo, senão
  // "quero fazer uma reserva" (bate só a primeira) seria confundido com isso.
  const bateuIntencaoDeAlterar =
    bateuPalavraChave &&
    variacoes(config?.palavra_chave_alterar_reserva || PALAVRAS_ALTERACAO_PADRAO).some((v) =>
      normalizar(textoDaMensagem!).includes(v)
    );

  // No meio de uma reserva nova, "cancelar" é sobre ela (ver encerrarSemReservar).
  if (config?.reserva_habilitada && !ehBotaoDaReserva(payloadDoBotao) && conversa?.fluxo_atual !== "reserva") {
    const pedido = pedeCancelamento(textoDaMensagem);
    if (pedido === "reserva" || (pedido && !equipeNaConversa)) {
      const abertas = await reservasEmAberto(admin, conta.id, idDoCliente);
      if (abertas.length > 0) {
        await perguntarSeCancela(admin, conta, idDoCliente, abertas);
        return true;
      }
      // Com o Gemini ligado é ele que responde, com o telefone da casa.
      if (pedido === "reserva" && config.chatbot_direct_habilitado === false) {
        await enviarMensagemDirect(conta.access_token, idDoCliente, NAO_ACHEI_RESERVA);
        return true;
      }
    }
  }

  // Checada ANTES da palavra-chave de reserva normal: como "mudar minha reserva" também contém a
  // palavra "reserva", sem essa prioridade o código abaixo recomeçaria uma reserva NOVA do zero em
  // vez de editar a que já existe. Na confirmação, "mudar a reserva" é a que está na tela.
  const confirmando = conversa?.fluxo_atual === "reserva" && conversa.etapa_atual === "confirmacao";
  if (bateuIntencaoDeAlterar && !confirmando && conversa?.fluxo_atual !== "alterar_reserva") {
    if (conversa) await encerrarConversa(admin, conversa.id);
    await iniciarFluxoDeAlteracao(admin, conta, idDoCliente, config);
    return true;
  }

  // "Queria uma mesa pra 4" também é pedido de reserva. Quem já tem uma e quer "uma mesa na janela" fala
  // dela: responde o Gemini, que recebe os dados da reserva.
  const pediuMesa =
    !bateuPalavraChave &&
    semNadaEmAndamento &&
    Boolean(config?.reserva_habilitada && textoDaMensagem && pedeMesa(textoDaMensagem)) &&
    !(await proximaReservaDoCliente(admin, conta.id, idDoCliente));

  if (pediuMesa || (bateuPalavraChave && !bateuIntencaoDeAlterar && !(conversa && continuaAReserva(conversa, textoDaMensagem!)))) {
    if (conversa) await encerrarConversa(admin, conversa.id);

    // Quer cancelar, já tem reserva ou vai sem: quem responde é o atendimento normal, que recebe os
    // dados da reserva da pessoa (ver responderComGemini).
    if (config?.chatbot_direct_habilitado !== false) {
      if (naoPedeReservaNova(textoDaMensagem!)) return false;
      if (perguntaDaReservaFeita(textoDaMensagem!) && (await proximaReservaDoCliente(admin, conta.id, idDoCliente))) return false;
    }

    await iniciarFluxo(admin, conta, idDoCliente, config, { texto: textoDaMensagem! });
    return true;
  }

  // Achado em 02/11/2026 (relatório semanal do Único com número de atendimentos bem maior que o
  // real): mensagem sem texto nem payload (áudio, figurinha, reação etc.) chegando DURANTE um
  // fluxo ativo é ignorada silenciosamente por continuarFluxo/continuarFluxoDeAlteracao (mesmo
  // guard que já existia lá dentro, ver comentário nessas funções) — mas como processarMensagemDe
  // Reserva sempre devolvia `true` aqui, o webhook registrava isso como um "atendimento
  // respondido" de verdade mesmo sem ter feito nada. Confirmado no banco: 23 dessas linhas
  // fantasma só nessa conta, numa semana. Repete AQUI a mesma condição (em vez de mudar o tipo de
  // retorno das duas funções, que têm um switch grande por dentro) só pra decidir certo o que
  // volta pro webhook — sem nenhum comportamento de resposta mudando.
  if (conversa?.fluxo_atual === "alterar_reserva") {
    if (!textoDaMensagem) return false;
    await continuarFluxoDeAlteracao(admin, conta, idDoCliente, conversa, textoDaMensagem, config);
    return true;
  }

  if (conversa?.fluxo_atual === "reserva") {
    if (!textoDaMensagem && !payloadDoBotao) return false;
    // Oferta da lista de espera sem sim nem não: a pessoa mudou de assunto, o atendimento normal responde.
    if (
      conversa.etapa_atual === "lista_espera" &&
      payloadDoBotao !== RESERVA_ESPERA_SIM &&
      payloadDoBotao !== RESERVA_ESPERA_NAO &&
      interpretarRespostaDaEspera(textoDaMensagem) === null
    ) {
      await encerrarConversa(admin, conversa.id);
      return false;
    }
    await continuarFluxo(
      { admin, conta, idDoCliente, conversaId: conversa.id, etapa: conversa.etapa_atual, config, dados: conversa.dados_coletados ?? {} },
      textoDaMensagem,
      payloadDoBotao
    );
    return true;
  }

  return false;
}

/** Na confirmação, "já está reservado?" e "pode ser mais cedo?" já têm resposta pronta no fluxo. */
const SOBRE_A_PROPRIA_RESERVA = /\b(?:reserv|confirm|marcad|mesa|lugar|hora|cedo|tarde|mud|troc|alter)/;

/**
 * Dúvida no meio da reserva ("quanto custa o rodízio?"): o fluxo só repetia "ainda preciso saber o
 * dia" e ninguém respondia. Devolve a instrução pro Gemini responder antes; o fluxo segue depois, sem
 * mudar nada. null quando a pergunta já é a resposta ("pode ser sábado?") ou não há reserva em andamento.
 */
export async function duvidaNoMeioDaReserva(admin: Admin, accountId: string, idDoCliente: string, mensagem: any): Promise<string | null> {
  const texto: string | undefined = mensagem?.quick_reply ? undefined : mensagem?.text;
  if (!texto || !ehPergunta(texto) || perguntaSeDa(texto)) return null;

  const { data: conversa } = await admin
    .from("chatbot_conversations")
    .select("etapa_atual, dados_coletados, atualizado_em")
    .eq("account_id", accountId)
    .eq("instagram_scoped_id", idDoCliente)
    .eq("fluxo_atual", "reserva")
    .maybeSingle();
  if (!conversa || Date.now() - new Date(conversa.atualizado_em).getTime() > TIMEOUT_CONVERSA_ABANDONADA_MS) return null;
  const etapa: string = conversa.etapa_atual;
  const confirmando = etapa === "confirmacao";
  if (!confirmando && !AINDA_FALTA[etapa]) return null;

  const { data: config } = await buscarConfig(admin, accountId);
  if (!config || config.chatbot_direct_habilitado === false) return null;
  // Com a palavra "reserva" a pessoa pode estar recomeçando ou mudando a que já tem: é com o fluxo.
  if (mensagemBateComPalavraChaveDeReserva(config, texto) || ehPedidoDeCancelamento(texto)) return null;
  const respondeAoFluxo =
    Object.keys(entenderResposta(etapa, texto, hojeEmSaoPauloISO())).length > 0 ||
    querOutroDia(texto) ||
    (confirmando && (interpretarSimNao(undefined, texto) !== null || SOBRE_A_PROPRIA_RESERVA.test(normalizar(texto))));
  if (respondeAoFluxo && !falaDePreco(texto)) return null;

  const anotado = resumoCurto(conversa.dados_coletados ?? {});
  const regras = config.reserva_regras_texto?.trim();
  return (
    `O cliente está no MEIO de uma reserva automática por aqui${anotado ? ` (anotado até agora: ${anotado})` : ""}, AINDA NÃO confirmada, e parou para tirar uma dúvida. ` +
    "Logo depois da sua resposta o sistema repete sozinho a pergunta que falta. Responda SÓ a dúvida, de forma curta, sem cumprimentar e sem se despedir. " +
    'Não peça dados da reserva, não mande escrever "reserva", não diga que já está reservado e não prometa mesa, lugar, vaga nem horário: ' +
    `por aqui o cliente só escolhe o dia, o ${config.reserva_modo === "horario" ? "horário" : "período"} e o número de pessoas. ` +
    "NUNCA diga que o assunto está fora do seu conhecimento: se a resposta não estiver nas informações do negócio, diga em uma frase que isso é com a equipe e passe o telefone ou WhatsApp da casa que estiver nelas." +
    (regras ? `\n\nRegras da reserva nesta casa:\n${regras}` : "")
  );
}

/** Botão da reserva tocado depois que ela terminou ou expirou. */
async function responderBotaoSemConversa(
  admin: Admin,
  conta: Conta,
  idDoCliente: string,
  config: any,
  botao: string
): Promise<boolean> {
  if (botao === RESERVA_CONFIRMAR_SIM || botao === RESERVA_CONFIRMAR_NAO) {
    const abertas = await reservasEmAberto(admin, conta.id, idDoCliente);
    if (abertas.length > 0) {
      const confirmada = "Sua reserva está confirmada";
      if (botao === RESERVA_CONFIRMAR_NAO) await perguntarSeCancela(admin, conta, idDoCliente, abertas, { abertura: confirmada });
      else await enviarMensagemDirect(conta.access_token, idDoCliente, `${confirmada}: ${resumoCurto(abertas[0])}.`);
      return true;
    }
    if (botao === RESERVA_CONFIRMAR_NAO) return false;
    const aviso = "Esse pedido de reserva já expirou, mas a gente faz outro rapidinho.";
    await iniciarFluxo(admin, conta, idDoCliente, config, { aviso });
    return true;
  }
  if (botao.startsWith("RESERVA_ESPERA_")) return false;
  await iniciarFluxo(admin, conta, idDoCliente, config, { botao });
  return true;
}

/** A palavra "reserva" no meio de uma reserva: é resposta da pergunta atual, ou a pessoa quer recomeçar? */
function continuaAReserva(conversa: { fluxo_atual: string; etapa_atual: string; dados_coletados: any }, texto: string): boolean {
  if (conversa.fluxo_atual !== "reserva" || conversa.etapa_atual.startsWith("lista_espera")) return false;
  if (ehPedidoDeCancelamento(texto)) return true;
  if (naoPedeReservaNova(texto)) return false;
  const trazAlgo = querOutroDia(texto) || Object.keys(entenderPedido(texto, hojeEmSaoPauloISO())).length > 0;
  // Vaga que abriu na lista de espera vale só pro dia pedido: outro pedido é uma reserva nova.
  if (conversa.dados_coletados?.da_lista_espera) return !trazAlgo && !soPedeReserva(texto);
  return trazAlgo || (!ETAPAS_DA_DATA.includes(conversa.etapa_atual) && !soPedeReserva(texto));
}

/** A próxima reserva confirmada desta pessoa na conta (hoje ou depois). */
export async function proximaReservaDoCliente(admin: Admin, accountId: string, idDoCliente: string) {
  const { data, error } = await admin
    .from("chatbot_reservations")
    .select("id, cliente_nome, data_reserva, periodo, quantidade_pessoas")
    .eq("account_id", accountId)
    .eq("instagram_scoped_id", idDoCliente)
    .gte("data_reserva", hojeEmSaoPauloISO())
    .order("data_reserva", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (error) console.error("Falha ao buscar a reserva do cliente:", error);
  return data;
}

/**
 * Fluxo separado (mais curto) pra quando o cliente já tem uma reserva e quer só mudar a
 * quantidade de pessoas — nunca a data (decisão de negócio: outro dia é reserva nova). Assume que
 * a pessoa tem no máximo UMA reserva futura em aberto (confirmado que é sempre assim na prática) e
 * pega a mais próxima; se um dia isso deixar de ser verdade, o pior caso é editar a reserva errada
 * (mais próxima) em vez de travar — aceitável, e visível no log de alterações.
 */
async function iniciarFluxoDeAlteracao(admin: Admin, conta: Conta, idDoCliente: string, config: any) {
  const agora = agoraEmSaoPaulo();
  const [reserva] = await reservasEmAberto(admin, conta.id, idDoCliente);

  if (!reserva) {
    await enviarMensagemDirect(
      conta.access_token,
      idDoCliente,
      "Não encontrei nenhuma reserva em aberto no seu nome por aqui. Se quiser fazer uma nova, é só chamar."
    );
    return;
  }

  const ehHoje = reserva.data_reserva === paraISO(agora);
  if (ehHoje && passouDoCutoff(config?.alteracao_cutoff_horario ?? null, agora.hora, agora.minuto)) {
    await enviarMensagemDirect(
      conta.access_token,
      idDoCliente,
      "Não dá mais pra alterar a quantidade de pessoas por aqui pra hoje — pode avisar a equipe direto na chegada."
    );
    return;
  }

  const { error } = await admin.from("chatbot_conversations").upsert(
    {
      account_id: conta.id,
      instagram_scoped_id: idDoCliente,
      fluxo_atual: "alterar_reserva",
      etapa_atual: "aguardando_quantidade",
      dados_coletados: { reservaId: reserva.id, quantidadeAtual: reserva.quantidade_pessoas ?? 0 },
      atualizado_em: new Date().toISOString(),
    },
    { onConflict: "account_id,instagram_scoped_id" }
  );
  if (error) throw error;

  await enviarMensagemDirect(
    conta.access_token,
    idDoCliente,
    `Achei sua reserva: ${resumoCurto(reserva)}. Quantas pessoas vão ser no total?\n\n${SO_MUDA_PESSOAS}`
  );
}

async function continuarFluxoDeAlteracao(
  admin: Admin,
  conta: Conta,
  idDoCliente: string,
  conversa: { id: string; dados_coletados: any },
  textoDaMensagem: string,
  config: any
) {
  if (ehPedidoDeCancelamento(textoDaMensagem)) {
    await enviarMensagemDirect(
      conta.access_token,
      idDoCliente,
      `Sem problema, não mudei nada: sua reserva continua valendo. Se era pra cancelar, ${COMO_CANCELAR}.`
    );
    await encerrarConversa(admin, conversa.id);
    return;
  }

  const novaQuantidade = entenderQuantidade(textoDaMensagem, hojeEmSaoPauloISO());
  if (!novaQuantidade) {
    await enviarMensagemDirect(conta.access_token, idDoCliente, `Quantas pessoas vão ser no total?\n\n${SO_MUDA_PESSOAS}`);
    return;
  }

  const dados = conversa.dados_coletados ?? {};
  const { data: reserva } = await admin.from("chatbot_reservations").select("periodo, cliente_nome").eq("id", dados.reservaId).maybeSingle();
  const diaInteiro = config?.reserva_modo === "horario";
  const { data: resultado, error: erroAoAtualizar } = await admin
    .rpc("chatbot_alterar_pessoas_da_reserva", {
      p_reserva_id: dados.reservaId,
      p_account_id: conta.id,
      p_pessoas: novaQuantidade,
      p_limite: limiteMaximoDoPeriodo(config, diaInteiro ? undefined : reserva?.periodo ?? undefined) ?? null,
      p_dia_inteiro: diaInteiro,
    })
    .maybeSingle<{ situacao: "ok" | "lotado" | "nao_encontrada"; anterior: number | null }>();

  if (erroAoAtualizar || !resultado) {
    console.error("Falha ao atualizar quantidade de pessoas da reserva:", erroAoAtualizar);
    await enviarMensagemDirect(
      conta.access_token,
      idDoCliente,
      "Deu um probleminha aqui pra atualizar sua reserva — pode tentar de novo em alguns minutos? Se persistir, chama a gente direto."
    );
    return;
  }

  if (resultado.situacao !== "ok") {
    await enviarMensagemDirect(
      conta.access_token,
      idDoCliente,
      resultado.situacao === "lotado"
        ? `Não temos mais lugares pra ${gente(novaQuantidade)} nesse dia. Sua reserva continua valendo pra ${gente(resultado.anterior ?? 0)}.`
        : "Não encontrei mais essa reserva por aqui. Se quiser fazer uma nova, é só chamar."
    );
    await encerrarConversa(admin, conversa.id);
    return;
  }

  const anterior = resultado.anterior ?? novaQuantidade;
  const [registro] = await Promise.all([
    admin.from("chatbot_reservas_log").insert({
      account_id: conta.id,
      reserva_id: dados.reservaId,
      cliente_nome: reserva?.cliente_nome ?? null,
      autor: AUTOR_CLIENTE,
      acao: "editado",
      detalhe: `quantidade de pessoas alterada de ${anterior} para ${novaQuantidade}`,
    }),
    ajustarTotalAcumulado(admin, conta.id, 0, novaQuantidade - anterior),
  ]);
  if (registro.error) console.error("Falha ao registrar a mudança no log:", registro.error);

  await enviarMensagemDirect(
    conta.access_token,
    idDoCliente,
    `Prontinho, atualizei sua reserva pra ${gente(novaQuantidade)}.`
  );
  await encerrarConversa(admin, conversa.id);
}

/**
 * Soma incremental do total acumulado (ver função `incrementar_reserva_totais_acumulados` no
 * banco) — nunca deixa esse ajuste quebrar o fluxo de reserva se falhar por qualquer motivo (é só
 * um contador pra tela de estatísticas, não afeta a reserva em si).
 */
export async function ajustarTotalAcumulado(
  admin: Admin,
  accountId: string,
  deltaReservas: number,
  deltaPessoas: number
): Promise<void> {
  const { error } = await admin.rpc("incrementar_reserva_totais_acumulados", {
    p_account_id: accountId,
    p_delta_reservas: deltaReservas,
    p_delta_pessoas: deltaPessoas,
    p_atualizado_em: paraISO(agoraEmSaoPaulo()),
  });

  if (error) {
    console.error("Falha ao ajustar total acumulado de reservas:", error);
  }
}

// --- Cancelamento pelo próprio cliente ---
//
// Nada sai do banco sem a pessoa confirmar o que está escrito na pergunta. A cópia da reserva fica
// guardada (gatilho em chatbot_reservations) e volta com a ferramenta restaurar_reserva.

const NAO_ACHEI_RESERVA =
  "Não achei nenhuma reserva sua feita aqui pelo Direct. Se ela foi feita pelo link, por telefone ou por outra pessoa, quem cancela é a equipe.";
const RESERVA_JA_SAIU = "Essa reserva já não está mais em aberto por aqui. Se quiser fazer outra, é só chamar.";

type ReservaEmAberto = { id: string; data_reserva: string; periodo: string | null; quantidade_pessoas: number };

/** As reservas desta pessoa, de hoje em diante. Falha no banco vira erro: "não achei" seria mentira. */
async function reservasEmAberto(admin: Admin, accountId: string, idDoCliente: string): Promise<ReservaEmAberto[]> {
  const { data, error } = await admin
    .from("chatbot_reservations")
    .select("id, data_reserva, periodo, quantidade_pessoas")
    .eq("account_id", accountId)
    .eq("instagram_scoped_id", idDoCliente)
    .gte("data_reserva", hojeEmSaoPauloISO())
    .order("data_reserva", { ascending: true })
    .limit(10);
  if (error) throw error;
  return data ?? [];
}

async function perguntarSeCancela(
  admin: Admin,
  conta: Conta,
  idDoCliente: string,
  abertas: ReservaEmAberto[],
  { abertura = "Achei sua reserva", soBotao = false }: { abertura?: string; soBotao?: boolean } = {}
) {
  // Meta: até 3 botões, com até 20 letras cada um.
  const opcoes = abertas.slice(0, 3);
  if (!soBotao) {
    const { error } = await admin.from("chatbot_conversations").upsert(
      {
        account_id: conta.id,
        instagram_scoped_id: idDoCliente,
        fluxo_atual: "cancelar_reserva",
        etapa_atual: opcoes.length > 1 ? "escolher" : "confirmar",
        dados_coletados: { reservas: opcoes.map((r) => r.id) },
        atualizado_em: new Date().toISOString(),
      },
      { onConflict: "account_id,instagram_scoped_id" }
    );
    if (error) throw error;
  }

  if (opcoes.length > 1) {
    await enviarMensagemComBotoes(
      conta.access_token,
      idDoCliente,
      `Qual reserva você quer cancelar?\n\n${opcoes.map((r, i) => `${i + 1}. ${resumoCurto(r)}`).join("\n")}`,
      opcoes.map((r, i) => ({ titulo: `${i + 1}. ${nomeDoDia(r.data_reserva).replace("-feira", "")}`, payload: CANCELAR_QUAL + r.id }))
    );
    return;
  }
  await enviarMensagemComBotoes(conta.access_token, idDoCliente, `${abertura}: ${resumoCurto(opcoes[0])}. Quer cancelar?`, [
    { titulo: "Sim, cancelar", payload: CANCELAR_SIM + opcoes[0].id },
    { titulo: "Não, manter", payload: CANCELAR_NAO + opcoes[0].id },
  ]);
}

/** A resposta escrita ("sim", "não", "a 2") vira o botão que diz a mesma coisa. */
function botaoEquivalente(conversa: { etapa_atual: string; dados_coletados: any }, texto: string | undefined): string | null {
  const ids: string[] = conversa.dados_coletados?.reservas ?? [];
  if (conversa.etapa_atual === "escolher") {
    const escolhida = ids[Number(texto?.match(/^\D*(\d)\D*$/)?.[1]) - 1];
    return escolhida ? CANCELAR_QUAL + escolhida : null;
  }
  const quer = respondeCancelamento(texto);
  return quer === null || !ids[0] ? null : (quer ? CANCELAR_SIM : CANCELAR_NAO) + ids[0];
}

/** Devolve true quando a resposta foi outra pergunta, que já ficou gravada na conversa. */
async function responderCancelamento(
  admin: Admin,
  conta: Conta,
  idDoCliente: string,
  config: any,
  escolha: string,
  emOutraConversa: boolean
): Promise<boolean> {
  const id = escolha.slice(escolha.lastIndexOf("_") + 1);
  if (escolha.startsWith(CANCELAR_SIM)) {
    await cancelarReserva(admin, conta, idDoCliente, config, id);
    return false;
  }
  const reserva = (await reservasEmAberto(admin, conta.id, idDoCliente)).find((r) => r.id === id);
  if (reserva && escolha.startsWith(CANCELAR_QUAL)) {
    // Sem apagar a reserva nova que a pessoa esteja fazendo: aí a resposta é só pelo botão.
    await perguntarSeCancela(admin, conta, idDoCliente, [reserva], { abertura: "A reserva é esta", soBotao: emOutraConversa });
    return true;
  }
  await enviarMensagemDirect(
    conta.access_token,
    idDoCliente,
    reserva ? `Combinado! Sua reserva continua valendo: ${resumoCurto(reserva)}.` : RESERVA_JA_SAIU
  );
  return false;
}

async function cancelarReserva(admin: Admin, conta: Conta, idDoCliente: string, config: any, reservaId: string) {
  // Apaga e lê na mesma gravação: dois toques seguidos cancelam uma vez só.
  const { data, error } = await admin
    .from("chatbot_reservations")
    .delete()
    .eq("id", reservaId)
    .eq("account_id", conta.id)
    .eq("instagram_scoped_id", idDoCliente)
    .gte("data_reserva", hojeEmSaoPauloISO())
    .select("id, cliente_nome, cliente_instagram_username, data_reserva, periodo, quantidade_pessoas, whatsapp, sheet_sincronizado");
  // Nada foi dito ainda: a mensagem volta pra fila e é tentada de novo.
  if (error) throw error;

  const reserva = data?.[0];
  if (!reserva) {
    await enviarMensagemDirect(conta.access_token, idDoCliente, RESERVA_JA_SAIU);
    return;
  }

  // A equipe fica sabendo mesmo que a resposta pro cliente falhe.
  const resumo = resumoCurto(reserva);
  const [registro, outra] = await Promise.all([
    admin.from("chatbot_reservas_log").insert({
      account_id: conta.id,
      reserva_id: reserva.id,
      cliente_nome: reserva.cliente_nome,
      autor: AUTOR_CLIENTE,
      acao: "cancelado",
      detalhe: `Reserva cancelada: ${resumo}`,
    }),
    proximaReservaDoCliente(admin, conta.id, idDoCliente),
    ajustarTotalAcumulado(admin, conta.id, -1, -reserva.quantidade_pessoas),
    notificarReservaCancelada(admin, conta.id, reserva.cliente_nome, resumo),
  ]);
  if (registro.error) console.error("Falha ao registrar o cancelamento no log:", registro.error);

  await enviarMensagemDirect(
    conta.access_token,
    idDoCliente,
    `Prontinho, cancelei sua reserva de ${resumo}. Obrigado por avisar! ` +
      (outra ? `A de ${resumoCurto(outra)} continua valendo.` : "Se quiser marcar outro dia, é só chamar.")
  );

  if (!reserva.sheet_sincronizado) return;
  try {
    // A planilha só recebe linhas: uma com as pessoas em negativo mantém a soma do dia certa.
    await sincronizarComPlanilha(admin, config, reserva.id, {
      nome: `CANCELADA: ${reserva.cliente_nome ?? "cliente"}`,
      username: reserva.cliente_instagram_username,
      quantidade_pessoas: -reserva.quantidade_pessoas,
      whatsapp: reserva.whatsapp,
      data_reserva_br: formatarDataBR(paraDataSimplesDeISO(reserva.data_reserva)),
      periodo: reserva.periodo,
    });
  } catch (erro) {
    console.error("Falha ao marcar o cancelamento na planilha:", erro);
  }
}

// --- Reserva nova ---
//
// Cada resposta passa por `entenderResposta`, que pega dia, período (ou horário), pessoas e WhatsApp
// de onde vierem na frase. `seguirReserva` junta isso ao que já se sabe e pergunta só o que falta.

type Andamento = {
  admin: Admin;
  conta: Conta;
  idDoCliente: string;
  /** Vazio enquanto a reserva nova ainda não foi gravada. */
  conversaId?: string;
  etapa: string;
  config: any;
  dados: any;
  /** Vai antes da primeira mensagem de uma reserva nova. */
  saudacao?: string;
};

async function iniciarFluxo(
  admin: Admin,
  conta: Conta,
  idDoCliente: string,
  config: any,
  { texto, botao, aviso }: { texto?: string; botao?: string; aviso?: string }
) {
  if (config?.reserva_pausa_ativa) {
    const mensagemDePausa =
      config.reserva_pausa_mensagem?.trim() ||
      "No momento não estamos aceitando novas reservas por aqui. Assim que reabrirmos, avisamos por aqui.";
    await enviarMensagemDirect(conta.access_token, idDoCliente, mensagemDePausa);
    return;
  }

  const perfil = await buscarPerfilDoCliente(conta.access_token, idDoCliente);
  const pedido = botao ? pedidoDoBotao(botao) : entenderPedido(texto, hojeEmSaoPauloISO());
  const semData = !pedido.dataISO && !pedido.diaTrocado && !pedido.doisDias;
  await seguirReserva(
    {
      admin,
      conta,
      idDoCliente,
      etapa: semData && (botao === RESERVA_DATA_OUTRO || querOutroDia(texto)) ? "data_customizada" : "data",
      config,
      dados: { nome: perfil.nome, username: perfil.username },
      // Só existe se a conta tiver configurado uma (campo opcional).
      saudacao: aviso ?? config?.reserva_msg_inicial?.trim(),
    },
    pedido,
    { escrito: Boolean(texto) }
  );
}

/**
 * Grava a etapa e o que já se sabe. Na reserva nova é aqui que a conversa nasce, numa gravação só e
 * antes de qualquer mensagem sair: quem manda "Reserva" e logo depois "pra hoje" não perde a segunda.
 */
async function salvarEtapa(r: Andamento, etapa: string) {
  const linha = { etapa_atual: etapa, dados_coletados: r.dados, atualizado_em: new Date().toISOString() };
  if (r.conversaId) {
    await r.admin.from("chatbot_conversations").update(linha).eq("id", r.conversaId);
    return;
  }
  const { data, error } = await r.admin
    .from("chatbot_conversations")
    .upsert(
      { account_id: r.conta.id, instagram_scoped_id: r.idDoCliente, fluxo_atual: "reserva", ...linha },
      { onConflict: "account_id,instagram_scoped_id" }
    )
    .select("id")
    .single();
  // Nada foi enviado ainda: a mensagem volta pra fila e é tentada de novo.
  if (error) throw error;
  r.conversaId = data.id;
}

async function encerrar(r: Andamento) {
  if (r.conversaId) await encerrarConversa(r.admin, r.conversaId);
}

/** Manda as partes numa mensagem só, com ou sem botões. */
async function dizer(r: Andamento, partes: (string | null | undefined)[], botoes?: { titulo: string; payload: string }[]) {
  const { saudacao } = r;
  delete r.saudacao;
  if (saudacao) await enviarMensagemDirect(r.conta.access_token, r.idDoCliente, saudacao);

  const texto = partes.filter(Boolean).join("\n\n");
  if (botoes) await enviarMensagemComBotoes(r.conta.access_token, r.idDoCliente, texto, botoes);
  else await enviarMensagemDirect(r.conta.access_token, r.idDoCliente, texto);
}

/** A pergunta de cada etapa. `antes` vai na frente, na mesma mensagem. */
const PERGUNTAS: Record<string, (r: Andamento, antes: string) => Promise<void>> = {
  data: (r, antes) => {
    const hoje = hojeEmSaoPauloISO();
    const amanha = somarDiasISO(hoje, 1);
    return dizer(
      r,
      [
        antes,
        r.config?.reserva_msg_pergunta_data?.trim() ||
          `Pra qual dia você quer reservar? Toque num botão abaixo ou escreva a data, tipo ${dataDeExemplo(r.config)}.`,
      ],
      [
        // Hoje e Amanhã só viram botão quando dá pra reservar neles.
        ...(problemaComAData(r.config, hoje) ? [] : [{ titulo: "Hoje", payload: RESERVA_DATA_HOJE }]),
        ...(problemaComAData(r.config, amanha) ? [] : [{ titulo: "Amanhã", payload: RESERVA_DATA_AMANHA }]),
        { titulo: "Outro dia", payload: RESERVA_DATA_OUTRO },
      ]
    );
  },
  data_customizada: (r, antes) =>
    dizer(r, [antes, `Pra qual dia? Pode escrever a data, tipo ${dataDeExemplo(r.config)}, ou o dia da semana.`]),
  conferir_data: (r, antes) => {
    const { data_reserva: data, data_reserva_br: dataBR } = r.dados;
    const dias = Math.round((Date.parse(data) - Date.parse(hojeEmSaoPauloISO())) / 86_400_000);
    const quando = dias === 0 ? "hoje" : dias === 1 ? "amanhã" : `daqui a ${dias} dias`;
    return dizer(
      r,
      [antes, `Só pra conferir: ${dataBR} é ${NOMES_DOS_DIAS[diaDaSemanaDe(data)]}, ${quando}. É essa data mesmo?`],
      [
        { titulo: "Sim, é essa", payload: RESERVA_DATA_CERTA },
        { titulo: "Não, outra data", payload: RESERVA_DATA_OUTRO },
      ]
    );
  },
  // Só aparece pra conta que oferece os dois (ver periodosHabilitadosDaConta).
  periodo: (r, antes) =>
    dizer(
      r,
      [antes, r.config?.reserva_msg_pergunta_periodo?.trim() || "É pro Almoço ou Jantar?"],
      [
        { titulo: "Almoço", payload: RESERVA_PERIODO_ALMOCO },
        { titulo: "Jantar", payload: RESERVA_PERIODO_JANTAR },
      ]
    ),
  // Mesmo campo configurável da pergunta do período: uma conta só usa um dos dois modos por vez.
  horario_livre: (r, antes) =>
    dizer(r, [antes, r.config?.reserva_msg_pergunta_periodo?.trim() || "Pra que horário você quer reservar? (ex: 20h, 20:00)"]),
  pessoas: (r, antes) =>
    dizer(r, [antes, r.config?.reserva_msg_pergunta_pessoas?.trim() || "Pra quantas pessoas é a reserva?"]),
  whatsapp: (r, antes) =>
    dizer(r, [antes, r.config?.reserva_msg_pergunta_whatsapp?.trim() || "Qual o melhor WhatsApp pra contato?"]),
  confirmacao: (r) => pedirConfirmacao(r.conta, r.idDoCliente, r.dados),
};

/** Quando a resposta não ajuda na pergunta atual. Serve também pra um "boa noite" no meio do caminho. */
const AINDA_FALTA: Record<string, (config: any) => string> = {
  data: (config) => `Ainda preciso saber o dia da reserva. Pode escrever a data, tipo ${dataDeExemplo(config)}, ou o dia da semana.`,
  data_customizada: (config) => AINDA_FALTA.data(config),
  periodo: () => "Ainda preciso saber: é pro Almoço ou Jantar?",
  horario_livre: () => "Ainda preciso saber o horário. Pode escrever tipo 20h ou 20:00.",
  pessoas: () => "Ainda preciso saber quantas pessoas vão. Pode escrever só o número total.",
  whatsapp: () => "Ainda preciso do seu WhatsApp, com DDD.",
};

/** Um dia próximo que a casa aceita, pra servir de exemplo. Quem copia o exemplo não reserva pra outro ano. */
function dataDeExemplo(config: any): string {
  const hoje = hojeEmSaoPauloISO();
  let dia = somarDiasISO(hoje, 2);
  for (let i = 3; i < 60 && problemaComAData(config, dia); i++) dia = somarDiasISO(hoje, i);
  return `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;
}

function querOutroDia(texto: string | undefined): boolean {
  return /\boutr[oa] (?:dia|data)\b|^outr[oa]\W*$/.test(normalizar(texto ?? ""));
}

async function irPara(r: Andamento, etapa: string, antes = "") {
  await salvarEtapa(r, etapa);
  await PERGUNTAS[etapa](r, antes);
}

/** O que cada etapa pergunta, em `dados_coletados`. */
const CAMPO_DA_ETAPA: Record<string, string> = {
  data: "data_reserva",
  data_customizada: "data_reserva",
  conferir_data: "data_reserva",
  periodo: "periodo",
  horario_livre: "periodo",
  pessoas: "quantidade_pessoas",
  whatsapp: "whatsapp",
};

async function seguirReserva(
  r: Andamento,
  pedido: PedidoEntendido,
  opcoes: { escrito?: boolean; dataConferida?: boolean } = {}
): Promise<void> {
  const { config, dados } = r;
  const porHorario = config?.reserva_modo === "horario";
  const hoje = hojeEmSaoPauloISO();
  const antes = { ...dados };
  let aviso = "";

  if (pedido.pessoas) dados.quantidade_pessoas = pedido.pessoas;
  if (pedido.whatsapp) dados.whatsapp = pedido.whatsapp;
  if (porHorario && pedido.horario) dados.periodo = formatarHoraMinuto(pedido.horario.h, pedido.horario.m);
  if (!porHorario && pedido.periodo) dados.periodo = pedido.periodo;

  // Dos dois dias possíveis, se só um está aberto é ele que a pessoa confere, sabendo que o outro não dá.
  const abertos = pedido.doisDias?.filter((dia) => !problemaComAData(config, dia)) ?? [];
  const dataISO = pedido.dataISO ?? (abertos.length > 1 ? undefined : abertos[0] ?? pedido.doisDias?.[0]);
  if (dataISO || pedido.diaTrocado || pedido.doisDias) {
    delete dados.data_reserva;
    delete dados.data_reserva_br;
  }
  const problema = dataISO ? problemaComAData(config, dataISO) : null;
  if (problema) dados.dia_recusado = true;
  if (dataISO && !problema) {
    delete dados.dia_recusado;
    dados.data_reserva = dataISO;
    dados.data_reserva_br = formatarDataBR(paraDataSimplesDeISO(dataISO));
  }
  const mudou = Object.values(CAMPO_DA_ETAPA).filter((campo) => dados[campo] !== antes[campo]);

  if (pedido.diaTrocado) {
    await perguntarODiaTrocado(r, pedido.diaTrocado);
    return;
  }
  if (abertos.length > 1 && !dataISO) {
    await perguntarQualDosDoisDias(r, `Só pra não errar: qual ${NOMES_DOS_DIAS[diaDaSemanaDe(abertos[0])]}?`, abertos);
    return;
  }

  if (porHorario && dados.periodo) {
    // Sem o dia ainda, basta caber em algum dia da semana.
    const janelas = ((config.reserva_horarios ?? []) as JanelaHorarioDoDia[]).filter(
      (j) => j.ativo && (!dados.data_reserva || j.dia === diaDaSemanaDe(dados.data_reserva))
    );
    const horario = janelas.map((j) => encaixarNaJanela(dados.periodo, j)).find(Boolean);
    const agora = agoraEmSaoPaulo();
    const jaPassou = horario && dados.data_reserva === hoje && minutosDoDia(horario) <= agora.hora * 60 + agora.minuto;
    if (horario && !jaPassou) dados.periodo = horario;
    else if (dados.data_reserva && janelas.length) {
      delete dados.periodo;
      aviso = jaPassou
        ? "Esse horário já passou."
        : `Pra ${nomeDoDia(dados.data_reserva)} o horário é das ${janelas[0].inicio} às ${janelas[0].fim}.`;
    }
  }
  if (!porHorario) {
    // Cobre quem escreve "almoço" numa casa que só abre pro jantar. Com um período só, nem pergunta.
    const periodos = periodosHabilitadosDaConta(config);
    if (dados.periodo && !periodos.includes(dados.periodo)) {
      aviso = `Por aqui as reservas são só pro ${periodoLegivel(periodos[0])}.`;
      delete dados.periodo;
    }
    if (periodos.length === 1) dados.periodo = periodos[0];
  }

  // Repete o que entendeu quando podia ter entendido errado: dia e hora escritos, ou mais coisa do
  // que foi perguntado. Toque em botão e "4 pessoas" seguem direto.
  const repete = mudou.some(
    (campo) => dados[campo] && (campo === "data_reserva" || (campo === "periodo" && porHorario) || campo !== CAMPO_DA_ETAPA[r.etapa])
  );
  const anotado = resumoCurto(dados, mudou.includes("whatsapp"));
  const frente = [problema, aviso, opcoes.escrito && repete && anotado ? `Anotei: ${anotado}.` : ""];

  if (!dados.data_reserva) {
    // Depois de uma data recusada voltam os botões; quem já pediu "Outro dia" continua escrevendo.
    const etapa = r.etapa === "data_customizada" && !problema ? "data_customizada" : "data";
    if (!problema && etapa === "data" && problemaComAData(config, hoje) === HOJE_JA_ENCERROU) frente.unshift(HOJE_JA_ENCERROU);
    await irPara(r, etapa, frente.filter(Boolean).join("\n\n"));
    return;
  }

  const longe = dados.data_reserva > somarDiasISO(hoje, DIAS_SEM_CONFERIR);
  const porConferir = pedido.doisDias || (mudou.includes("data_reserva") ? longe : r.etapa === "conferir_data");
  if (porConferir && !opcoes.dataConferida) {
    const outroDia = pedido.doisDias?.find((dia) => dia !== dados.data_reserva);
    await irPara(r, "conferir_data", [outroDia && problemaComAData(config, outroDia), aviso].filter(Boolean).join("\n\n"));
    return;
  }

  const falta = !dados.periodo ? (porHorario ? "horario_livre" : "periodo") : !dados.quantidade_pessoas ? "pessoas" : null;
  if (falta) {
    await irPara(r, falta, frente.filter(Boolean).join("\n\n"));
    return;
  }

  // Capacidade é por dia+período no modo de sempre, cada período com o próprio limite (ver
  // limiteMaximoDoPeriodo); no modo "horário livre" é por DIA inteiro (ver comentário em
  // prepararConfirmacaoDeReserva), por isso `null` no lugar do período. Recusa mesmo que ninguém
  // tenha reservado ainda, se só esse pedido já estourar o limite sozinho.
  const limiteMaximo = limiteMaximoDoPeriodo(config, porHorario ? undefined : dados.periodo);
  const soVeioOWhatsapp = r.etapa === "whatsapp" && mudou.every((campo) => campo === "whatsapp");
  if (typeof limiteMaximo === "number" && !soVeioOWhatsapp) {
    const jaReservado = await somaPessoasReservadas(r.admin, r.conta.id, dados.data_reserva, porHorario ? null : dados.periodo);
    if (!cabeNoLimite(jaReservado, dados.quantidade_pessoas, limiteMaximo)) {
      await dizer(r, [
        config?.reserva_mensagem_limite_maximo?.trim() ||
          "Nossas reservas do dia já estão encerradas porque todas as mesas já foram preenchidas. Nosso atendimento será apenas por ordem de chegada.",
      ]);
      if (!(await oferecerListaDeEspera(r))) await encerrar(r);
      return;
    }
  }

  if (!dados.whatsapp) {
    await irPara(r, "whatsapp", frente.filter(Boolean).join("\n\n"));
    return;
  }

  // As Regras (texto livre, cadastrado por conta — pode ser bem longo) e o resumo da reserva vão em
  // mensagens de texto simples, SEPARADAS da mensagem com botão — mandar tudo junto deixava o resumo
  // espremido dentro da mensagem de botão. Numa correção de última hora as regras não se repetem.
  await salvarEtapa(r, "confirmacao");
  const regras = config?.reserva_regras_texto?.trim();
  if (regras && r.etapa !== "confirmacao") await dizer(r, [regras]);
  await dizer(r, [aviso, `📋 Confirmando:\n${resumoDaReserva(dados)}.`]);
  await dizer(r, ["Posso confirmar?"], BOTOES_DE_CONFIRMACAO);
}

/** "às 8" vira 20:00 quando a casa só recebe à noite. null quando não cabe na janela do dia. */
function encaixarNaJanela(horario: string, janela: JanelaHorarioDoDia): string | null {
  const pedido = minutosDoDia(horario);
  const cabe = (minutos: number) => minutos >= minutosDoDia(janela.inicio) && minutos <= minutosDoDia(janela.fim);
  if (cabe(pedido)) return horario;
  const aNoite = pedido + 12 * 60;
  return pedido < 12 * 60 && cabe(aNoite) ? formatarHoraMinuto(Math.floor(aNoite / 60), aNoite % 60) : null;
}

async function perguntarQualDosDoisDias(r: Andamento, pergunta: string, dias: string[]) {
  await salvarEtapa(r, "data_customizada");
  await dizer(
    r,
    [pergunta],
    dias.map((dia) => {
      const nome = nomeDoDia(dia);
      return { titulo: nome[0].toUpperCase() + nome.slice(1), payload: RESERVA_DIA + dia };
    })
  );
}

/** "Sábado, 20/12" quando 20/12 é domingo. */
async function perguntarODiaTrocado(r: Andamento, { dataISO, diaFalado }: { dataISO: string; diaFalado: number }) {
  // O dia falado mais perto da data escrita.
  const distancia = ((diaFalado - diaDaSemanaDe(dataISO) + 10) % 7) - 3;
  const maisPerto = somarDiasISO(dataISO, distancia);
  const outroDia = maisPerto < hojeEmSaoPauloISO() ? somarDiasISO(maisPerto, 7) : maisPerto;
  const dias = [outroDia, dataISO].sort();
  r.dados.dias_em_duvida = dias;

  const [nome, data] = nomeDoDia(dataISO).split(", ");
  await perguntarQualDosDoisDias(r, `${data} é ${nome}, e você falou ${NOMES_DOS_DIAS[diaFalado]}. Qual dos dois dias?`, dias);
}

/** Toque num botão nosso, no mesmo formato do que é lido de um texto. */
function pedidoDoBotao(botao: string): PedidoEntendido {
  const hoje = hojeEmSaoPauloISO();
  if (botao === RESERVA_DATA_HOJE) return { dataISO: hoje };
  if (botao === RESERVA_DATA_AMANHA) return { dataISO: somarDiasISO(hoje, 1) };
  if (botao === RESERVA_PERIODO_ALMOCO) return { periodo: "almoco" };
  if (botao === RESERVA_PERIODO_JANTAR) return { periodo: "jantar" };
  if (botao.startsWith(RESERVA_DIA)) return { dataISO: botao.slice(RESERVA_DIA.length) };
  return {};
}

function mudaAlgo({ config, dados }: Andamento, pedido: PedidoEntendido): boolean {
  const quando =
    config?.reserva_modo === "horario"
      ? pedido.horario && formatarHoraMinuto(pedido.horario.h, pedido.horario.m)
      : pedido.periodo;
  return Boolean(
    pedido.diaTrocado ||
      pedido.doisDias ||
      (pedido.dataISO && pedido.dataISO !== dados.data_reserva) ||
      (pedido.pessoas && pedido.pessoas !== dados.quantidade_pessoas) ||
      (pedido.whatsapp && pedido.whatsapp !== dados.whatsapp) ||
      (quando && quando !== dados.periodo)
  );
}

async function encerrarSemReservar(r: Andamento) {
  const { admin, conta, idDoCliente, config, dados } = r;
  const jaTem = await proximaReservaDoCliente(admin, conta.id, idDoCliente);
  await dizer(r, [
    config?.reserva_msg_recusada?.trim() || "Sem problema, fica pra próxima! Se quiser reservar depois, é só chamar de novo.",
    // Quem já tem uma reserva pode achar que foi ela que cancelou.
    jaTem && `Sua reserva de ${resumoCurto(jaTem)} continua valendo. Pra cancelar essa também, ${COMO_CANCELAR}.`,
  ]);
  await encerrar(r);
  if (dados.da_lista_espera) await encerrarEspera(admin, conta.id, idDoCliente, dados.data_reserva, "desistiu");
}

async function continuarFluxo(r: Andamento, textoDaMensagem: string | undefined, payloadDoBotao: string | undefined) {
  const { admin, conta, idDoCliente, conversaId, etapa, config, dados } = r;

  // Proteção contra a Meta reentregando o MESMO toque/mensagem do cliente duas vezes com um ID de
  // mensagem diferente cada vez (por isso o dedup por message_id, lá no webhook, não pega esse
  // caso — o ID em si já vem diferente). Sintoma visto na prática: o botão "Posso confirmar?"
  // chegando duplicado pro cliente, sem ele ter feito nada duas vezes.
  //
  // A versão original guardava a "assinatura" (payload do botão, ou texto digitado) da última
  // mensagem processada dentro de dados_coletados, com um SELECT e depois um UPDATE separados —
  // só que isso tem uma corrida de verdade: duas entregas quase simultâneas da Meta pra mesma ação
  // do cliente, processadas por duas invocações concorrentes desta função, podem cada uma LER a
  // conversa antes de qualquer uma das duas ESCREVER, e as duas passam pela checagem. Era
  // exatamente o que fazia o "Posso confirmar?" às vezes sair duplicado mesmo com essa proteção no
  // lugar. Marcar a assinatura via `chatbot_marcar_assinatura_processada` (função no banco, ver
  // migration) faz a checagem E a marcação dentro do MESMO UPDATE, usando o lock de linha do
  // Postgres pra resolver a corrida: das duas chamadas concorrentes, só uma bate a condição do
  // WHERE (a que rodar primeiro); a outra, ao ser liberada, já vê a linha com a assinatura marcada
  // pela primeira e não bate mais — retorna false, e sabe que é duplicata. Isso também protege
  // contra o próprio cliente dando duplo toque sem querer no botão.
  const JANELA_DUPLICATA_SEGUNDOS = 30;
  const assinaturaDestaMensagem = payloadDoBotao ?? normalizar((textoDaMensagem ?? "").trim());

  if (assinaturaDestaMensagem) {
    const { data: assinaturaMarcada, error: erroAoMarcarAssinatura } = await admin.rpc(
      "chatbot_marcar_assinatura_processada",
      {
        p_conversa_id: conversaId,
        p_assinatura: assinaturaDestaMensagem,
        p_janela_segundos: JANELA_DUPLICATA_SEGUNDOS,
      }
    );

    if (erroAoMarcarAssinatura) throw erroAoMarcarAssinatura;
    if (!assinaturaMarcada) return;
  }

  // No toque em botão nosso vale o botão: o título dele ("Hoje") não é lido como texto.
  const botao = ehBotaoDaReserva(payloadDoBotao) ? payloadDoBotao : undefined;
  const escrito = botao ? undefined : textoDaMensagem;

  // Deixa a pessoa desistir a qualquer momento — sem isso, quem não quer mais reservar ficaria preso
  // respondendo pergunta até o fluxo expirar sozinho (1h).
  if (etapa !== "lista_espera" && (botao === RESERVA_CONFIRMAR_NAO || ehPedidoDeCancelamento(escrito))) {
    await encerrarSemReservar(r);
    return;
  }

  const pedido = botao ? pedidoDoBotao(botao) : entenderResposta(etapa, escrito, hojeEmSaoPauloISO());

  // Entre "Sábado, 16/01" e "Domingo, 17/01", a resposta "sábado" é 16/01, não o próximo sábado.
  const diaEscolhido =
    escrito &&
    !/\d/.test(escrito) &&
    dados.dias_em_duvida?.find((dia: string) => normalizar(escrito).includes(normalizar(NOMES_DOS_DIAS[diaDaSemanaDe(dia)]).split("-")[0]));
  if (diaEscolhido) {
    pedido.dataISO = diaEscolhido;
    delete pedido.doisDias;
  }
  delete dados.dias_em_duvida;
  // "4 pessoas no sábado", com um dos dois já escolhido: é o mesmo dia. Só um "não, sábado que vem" reabre.
  if (pedido.doisDias?.includes(dados.data_reserva) && (etapa !== "confirmacao" || interpretarSimNao(undefined, escrito))) {
    delete pedido.doisDias;
  }

  switch (etapa) {
    case "conferir_data": {
      const certa =
        botao === RESERVA_DATA_CERTA ? true : botao === RESERVA_DATA_OUTRO ? false : interpretarSimNao(undefined, escrito);
      const mesmaData = !pedido.diaTrocado && !pedido.doisDias && (!pedido.dataISO || pedido.dataISO === dados.data_reserva);
      if (certa === false && mesmaData) {
        await perguntarOutroDia(r);
        return;
      }
      const conferida = mesmaData && (certa === true || Boolean(pedido.dataISO));
      await seguirReserva(r, pedido, { escrito: !botao, dataConferida: conferida });
      return;
    }

    case "confirmacao": {
      // "Sim, mas somos 5" corrige e pergunta de novo: confirmar com o número velho seria pior que um
      // toque a mais. A vaga que abriu na lista de espera vale só pro que foi pedido.
      if (!dados.da_lista_espera && mudaAlgo(r, pedido)) {
        await seguirReserva(r, pedido, { escrito: !botao });
        return;
      }
      if (!dados.da_lista_espera && (botao === RESERVA_DATA_OUTRO || querOutroDia(escrito))) {
        await perguntarOutroDia(r);
        return;
      }

      const confirmou = interpretarSimNao(botao, escrito);

      if (confirmou === null) {
        const quando = config?.reserva_modo === "horario" ? "horário" : "período";
        const explicacao = dados.da_lista_espera
          ? `Essa vaga é pro que você tinha pedido: ${resumoDaReserva(dados)}.`
          : `Por aqui eu só anoto o dia, o ${quando} e o número de pessoas. Pra mudar um deles, é só escrever.`;
        await dizer(r, [`${explicacao} Posso confirmar assim?`], BOTOES_DE_CONFIRMACAO);
        return;
      }

      if (!confirmou) {
        await encerrarSemReservar(r);
        return;
      }

      const { falhou, lotado } = await finalizarReserva(r);
      if (falhou) {
        // A conversa fica, e o mesmo "Sim, confirmar" já vale de novo (sem isto, 30 s de toque ignorado).
        await admin.from("chatbot_conversations").update({ ultima_assinatura_processada: null }).eq("id", conversaId);
        return;
      }
      if (!(lotado && (await oferecerListaDeEspera(r)))) await encerrar(r);
      return;
    }

    case "lista_espera": {
      const quer =
        payloadDoBotao === RESERVA_ESPERA_SIM
          ? true
          : payloadDoBotao === RESERVA_ESPERA_NAO
            ? false
            : interpretarRespostaDaEspera(textoDaMensagem);

      if (!quer) {
        await enviarMensagemDirect(conta.access_token, idDoCliente, "Tudo bem! Se quiser reservar pra outro dia, é só chamar.");
        await encerrar(r);
        await encerrarEspera(admin, conta.id, idDoCliente, dados.data_reserva, "desistiu");
        return;
      }

      if (!dados.whatsapp) {
        await salvarEtapa(r, "lista_espera_whatsapp");
        await enviarMensagemDirect(
          conta.access_token,
          idDoCliente,
          "Combinado! Qual o seu WhatsApp, com DDD? Se eu não conseguir te chamar por aqui, a equipe te avisa por lá."
        );
        return;
      }

      await concluirEntradaNaEspera(r);
      return;
    }

    case "lista_espera_whatsapp": {
      const whatsapp = textoDaMensagem?.trim();
      if (!whatsapp || whatsapp.replace(/\D/g, "").length < 8) {
        await enviarMensagemDirect(
          conta.access_token,
          idDoCliente,
          "Não consegui entender — pode mandar o número de WhatsApp, com DDD?" + SUGESTAO_DE_CANCELAR
        );
        return;
      }
      dados.whatsapp = whatsapp;
      await concluirEntradaNaEspera(r);
      return;
    }

    default: {
      // Etapa desconhecida (não deveria acontecer) — encerra o fluxo pra não travar a conversa num
      // estado sem saída.
      if (!AINDA_FALTA[etapa]) {
        await encerrar(r);
        return;
      }
      const vazio = Object.keys(pedido).length === 0;
      if (botao === RESERVA_DATA_OUTRO || (vazio && querOutroDia(escrito))) {
        await perguntarOutroDia(r);
        return;
      }
      if (vazio) {
        await dizer(r, [(perguntaSeDa(escrito) ? "Já confiro pra você! " : "") + AINDA_FALTA[etapa](config) + SUGESTAO_DE_CANCELAR]);
        return;
      }
      await seguirReserva(r, pedido, { escrito: !botao });
      return;
    }
  }
}

async function perguntarOutroDia(r: Andamento) {
  delete r.dados.data_reserva;
  delete r.dados.data_reserva_br;
  await irPara(r, "data_customizada");
}

function gente(quantidade: number): string {
  return quantidade === 1 ? "1 pessoa" : `${quantidade} pessoas`;
}

/** No modo "horário livre", `periodo` já é o próprio horário ("20:00"). */
function periodoLegivel(periodo: string | null | undefined): string {
  return periodo === "almoco" ? "almoço" : periodo ?? "";
}

/** "sábado, 26/12, jantar, 4 pessoas", com o que já se sabe. */
export function resumoCurto(dados: any, comWhatsapp = false): string {
  return [
    dados.data_reserva && nomeDoDia(dados.data_reserva),
    periodoLegivel(dados.periodo),
    dados.quantidade_pessoas && gente(dados.quantidade_pessoas),
    comWhatsapp && dados.whatsapp && `WhatsApp ${dados.whatsapp}`,
  ]
    .filter(Boolean)
    .join(", ");
}

/** "4 pessoas, dia 27/12/2026 (domingo), jantar" (ou o horário, no modo livre). */
export function resumoDaReserva(dados: any): string {
  const diaDaSemana = dados.data_reserva ? ` (${NOMES_DOS_DIAS[diaDaSemanaDe(dados.data_reserva)]})` : "";
  const periodo = periodoLegivel(dados.periodo);
  return `${gente(dados.quantidade_pessoas)}, dia ${dados.data_reserva_br}${diaDaSemana}${periodo ? `, ${periodo}` : ""}`;
}

/** Período lotado: oferece aviso se abrir vaga. Devolve false quando não cabe oferecer. */
async function oferecerListaDeEspera(r: Andamento): Promise<boolean> {
  const { config, dados } = r;
  if (!config || config.reserva_lista_espera_habilitada === false || !dados.data_reserva) return false;
  const limite = limiteMaximoDoPeriodo(config, config.reserva_modo === "horario" ? undefined : dados.periodo);
  // Grupo maior que a casa inteira: nunca abriria vaga.
  if (typeof limite !== "number" || !cabeNoLimite(0, dados.quantidade_pessoas, limite)) return false;

  await salvarEtapa(r, "lista_espera");
  await dizer(r, ["Se abrir uma vaga nesse dia, quer que eu te avise?"], [
    { titulo: "Sim, me avise", payload: RESERVA_ESPERA_SIM },
    { titulo: "Não, obrigado", payload: RESERVA_ESPERA_NAO },
  ]);
  return true;
}

async function concluirEntradaNaEspera(r: Andamento) {
  const entrou = await entrarNaListaDeEspera(r.admin, r.conta.id, r.idDoCliente, r.dados);
  await dizer(r, [
    entrou
      ? `Pronto, você está na lista de espera: ${resumoDaReserva(r.dados)}. Se abrir uma vaga, a gente te avisa. Ainda não é uma reserva confirmada, tá?`
      : "Deu um probleminha aqui pra te colocar na lista — pode tentar de novo em alguns minutos?",
  ]);
  await encerrar(r);
}

const TEXTO_DE_RESERVA_PARADA =
  "Oi! Sua reserva ficou pela metade por aqui. Se ainda quiser, é só responder abaixo que eu termino pra você. Se mudou de ideia, pode ignorar esta mensagem. 😊";

/**
 * Lembrete único pra quem parou no meio da reserva: repete a pergunta em que a pessoa estava.
 * `reivindicar` roda logo antes do envio e devolve false se a pessoa respondeu nesse meio tempo.
 */
export async function lembrarReservaParada(
  admin: Admin,
  conta: Conta,
  idDoCliente: string,
  conversa: { etapa_atual: string; dados_coletados: any },
  reivindicar: () => Promise<boolean>
): Promise<boolean> {
  const { data: config } = await buscarConfig(admin, conta.id);
  if (!config?.reserva_habilitada || config.reserva_pausa_ativa || config.reserva_recuperacao_habilitada === false) return false;

  const dados = conversa.dados_coletados ?? {};
  // Queria um dia que não dava, e parou aí: "se ainda quiser, eu termino pra você" não ajuda.
  if (dados.dia_recusado) return false;
  if (dados.data_reserva && !dataAindaAceitaReserva(config, dados.data_reserva, dados.periodo)) return false;

  const perguntar = PERGUNTAS[conversa.etapa_atual];
  if (!perguntar || !(await reivindicar())) return false;

  await enviarMensagemDirect(conta.access_token, idDoCliente, TEXTO_DE_RESERVA_PARADA);
  await perguntar({ admin, conta, idDoCliente, etapa: conversa.etapa_atual, config, dados }, "");
  return true;
}

export async function pedirConfirmacao(conta: Conta, idDoCliente: string, dados: any) {
  await enviarMensagemComBotoes(conta.access_token, idDoCliente, `${resumoDaReserva(dados)}. Posso confirmar?`, BOTOES_DE_CONFIRMACAO);
}

const HOJE_JA_ENCERROU = "Nossas reservas de hoje já encerraram, mas posso te ajudar pra outro dia.";

/** Por que não dá pra reservar nesse dia (frase pro cliente), ou null quando dá. */
function problemaComAData(config: any, dataISO: string): string | null {
  const agora = agoraEmSaoPaulo();
  const hoje = paraISO(agora);
  if (dataISO < hoje) return "Essa data já passou.";
  if (dataISO === hoje) {
    const janela = config?.reserva_modo === "horario" ? janelaDoDiaDaSemana(config.reserva_horarios, hoje) : null;
    const terminou = janela && minutosDoDia(janela.fim) <= agora.hora * 60 + agora.minuto;
    if (terminou || passouDoCutoff(config?.reserva_cutoff_horario ?? null, agora.hora, agora.minuto)) return HOJE_JA_ENCERROU;
  }
  if (casaFechadaNoDia(config, dataISO)) {
    return `Não estamos aceitando reservas pra ${nomeDoDia(dataISO)}.`;
  }
  return null;
}

/** O dia não passou, não está bloqueado/fechado e, se for hoje, ainda dá tempo de reservar. */
export function dataAindaAceitaReserva(config: any, dataISO: string, periodo?: string | null): boolean {
  if (problemaComAData(config, dataISO)) return false;
  const agora = agoraEmSaoPaulo();
  if (dataISO > paraISO(agora)) return true;
  if (periodo === "almoco") return agora.hora < 14;
  if (periodo && /^\d{2}:\d{2}$/.test(periodo)) return minutosDoDia(periodo) > agora.hora * 60 + agora.minuto;
  return agora.hora < 20;
}

async function finalizarReserva({ admin, conta, idDoCliente, dados }: Andamento) {
  const resultado = await prepararConfirmacaoDeReserva(admin, conta.id, {
    nome: dados.nome ?? null,
    username: dados.username ?? null,
    instagram_scoped_id: idDoCliente,
    data_reserva: dados.data_reserva ?? null,
    data_reserva_br: dados.data_reserva_br ?? null,
    periodo: dados.periodo ?? null,
    quantidade_pessoas: dados.quantidade_pessoas ?? 0,
    whatsapp: dados.whatsapp ?? null,
  });

  // Avisa o cliente ANTES de tentar escrever na planilha — a reserva já está garantida no banco
  // nesse ponto (quando ok:true), então uma falha na planilha (rede, permissão) não pode virar um
  // "não deu certo" falso pro cliente.
  await enviarMensagemDirect(conta.access_token, idDoCliente, resultado.mensagem);

  if (resultado.ok && resultado.reservaId) {
    await sincronizarComPlanilha(admin, resultado.config, resultado.reservaId, dados);
  }
  if (resultado.ok) await encerrarEspera(admin, conta.id, idDoCliente, dados.data_reserva, "atendida");
  return resultado;
}

/**
 * Núcleo de "confirmar uma reserva" — checagem de capacidade, gravação em chatbot_reservations,
 * ajuste do total acumulado e os dois avisos (nova reserva / lotação atingida). Compartilhado
 * entre o fluxo do Instagram (`finalizarReserva`, acima), a reserva externa por link
 * (`src/app/api/r/[slug]/reservar/route.ts`) e a que a equipe inclui na tela de reservas
 * (`src/app/api/reservas/nova/route.ts`) — de propósito: são as MESMAS regras de capacidade valendo
 * em todos, lidas ao vivo de `chatbot_account_settings` a cada chamada, sem nenhuma sincronização
 * manual. Não manda mensagem nenhuma (isso é responsabilidade de quem chama, já que cada canal avisa
 * o cliente de um jeito) e não escreve na planilha (ver `sincronizarComPlanilha` — separado de
 * propósito, pra quem chama poder avisar o cliente antes).
 */
export async function prepararConfirmacaoDeReserva(
  admin: Admin,
  accountId: string,
  dados: {
    nome?: string | null;
    username?: string | null;
    instagram_scoped_id?: string | null;
    data_reserva: string | null;
    data_reserva_br?: string | null;
    periodo: string | null;
    quantidade_pessoas: number;
    whatsapp: string | null;
  },
  // Só a equipe pode passar da lotação, depois de avisada (/api/reservas/nova). Direct e link, nunca.
  { acimaDaLotacao = false }: { acimaDaLotacao?: boolean } = {}
): Promise<{
  ok: boolean;
  mensagem: string;
  reservaId?: string;
  config: any;
  /** As últimas vagas foram embora enquanto a pessoa respondia. */
  lotado?: boolean;
  /** O banco não respondeu: nada foi gravado, dá pra tentar de novo. */
  falhou?: boolean;
}> {
  const { data: config, error: erroAoBuscarConfig } = await buscarConfig(admin, accountId);
  const falha = {
    ok: false,
    falhou: true,
    config,
    mensagem:
      "Deu um probleminha aqui pra registrar sua reserva — pode tentar de novo em alguns minutos? Se persistir, chama a gente direto.",
  };
  // Sem a configuração não dá pra saber a lotação: gravar assim podia passar do limite.
  if (erroAoBuscarConfig) return falha;

  // Último cinto de segurança contra reserva com data passada — a reserva externa (/api/r/[slug]/
  // reservar) já recusa isso antes de chegar aqui, e o fluxo do Instagram agora também recusa na
  // etapa "data_customizada" (ver case lá em cima) — mas essa função é o ÚNICO ponto que os dois
  // canais realmente atravessam antes de gravar, então repete a checagem aqui pra nenhum caminho
  // futuro escapar dela por esquecimento.
  if (dados.data_reserva && dados.data_reserva < paraISO(agoraEmSaoPaulo())) {
    return {
      ok: false,
      config,
      mensagem: "Essa data já passou — pode pedir pra reservar de novo com uma data a partir de hoje?",
    };
  }

  // Modo "horário livre": a lotação máxima vale pro DIA inteiro, não por período — não faria
  // sentido separar por período quando nem existe período (dados.periodo aqui guarda o horário
  // digitado, ex: "20:00", um valor diferente a cada reserva). `undefined` no lugar do período faz
  // limiteMaximoDoPeriodo cair sempre no valor do Almoço (= o único limite que esse modo usa) e
  // somaPessoasReservadas somar o dia inteiro, sem filtrar por periodo.
  const modoHorarioLivre = config?.reserva_modo === "horario";

  // A lotação é conferida e a reserva gravada na MESMA transação do banco (função
  // chatbot_confirmar_reserva), um pedido por vez pra cada dia+período: duas confirmações no mesmo
  // instante, pelo Direct ou pelo link, não passam mais juntas do limite.
  const limiteMaximo = limiteMaximoDoPeriodo(config, modoHorarioLivre ? undefined : dados.periodo ?? undefined);
  const pedido = {
    p_account_id: accountId,
    p_data: dados.data_reserva,
    p_periodo: dados.periodo ?? null,
    p_pessoas: dados.quantidade_pessoas,
    p_limite: !acimaDaLotacao && (modoHorarioLivre || dados.periodo) ? limiteMaximo ?? null : null,
    p_dia_inteiro: modoHorarioLivre,
    p_scoped_id: dados.instagram_scoped_id ?? null,
    p_nome: dados.nome ?? null,
    p_username: dados.username ?? null,
    p_whatsapp: dados.whatsapp ?? null,
  };
  const confirmar = () =>
    admin
      .rpc("chatbot_confirmar_reserva", pedido)
      .maybeSingle<{ situacao: "ok" | "lotado" | "repetida"; reserva_id: string | null; ja_reservado: number }>();

  let { data: gravacao, error: erroAoSalvar } = await confirmar();
  if (erroAoSalvar) {
    // Repetir é seguro: se a primeira chamada gravou e só a resposta se perdeu, volta "repetida".
    console.error("Falha ao salvar reserva no banco, tentando de novo:", erroAoSalvar);
    ({ data: gravacao, error: erroAoSalvar } = await confirmar());
    if (gravacao?.situacao === "repetida") gravacao.situacao = "ok";
  }

  if (erroAoSalvar || !gravacao) {
    console.error("Falha ao salvar reserva no banco:", erroAoSalvar);
    return falha;
  }

  if (gravacao.situacao === "lotado") {
    const mensagem =
      config?.reserva_mensagem_limite_maximo?.trim() ||
      "Nossas reservas do dia já estão encerradas porque todas as mesas já foram preenchidas. Nosso atendimento será apenas por ordem de chegada.";
    return { ok: false, mensagem, config, lotado: true };
  }

  const mensagemConfirmada =
    config?.reserva_msg_confirmada?.trim() ||
    "Reserva confirmada! Te esperamos por lá. Qualquer mudança, é só chamar por aqui de novo.";

  // Mesmo pedido chegando de novo: a reserva já existe, só confirma pro cliente (sem somar outra vez).
  if (gravacao.situacao === "repetida") return { ok: true, mensagem: mensagemConfirmada, config };

  const jaReservado = gravacao.ja_reservado;

  await ajustarTotalAcumulado(admin, accountId, 1, dados.quantidade_pessoas ?? 0);
  await notificarNovaReserva(admin, accountId, dados.nome ?? null, dados.data_reserva_br ?? null);

  // Os dois avisos abaixo disparam uma vez só cada, exatamente na reserva que faz a soma CRUZAR o
  // limiar (50% ou 100%) — as tentativas seguintes pra esse mesmo dia+período são recusadas antes
  // de chegar aqui (limite máximo) ou simplesmente não cruzam o limiar de novo (50%, que já passou),
  // então nenhum dos dois repete à toa a cada nova reserva.
  if (typeof limiteMaximo === "number" && dados.data_reserva && (modoHorarioLivre || dados.periodo)) {
    const totalComEssaReserva = jaReservado + dados.quantidade_pessoas;
    const periodoTexto = modoHorarioLivre
      ? "Hoje"
      : dados.periodo === "almoco"
        ? "Almoço"
        : dados.periodo === "jantar"
          ? "Jantar"
          : "Período";

    const metade = limiteMaximo / 2;
    if (jaReservado < metade && totalComEssaReserva >= metade) {
      await notificarLotacaoParcial(admin, accountId, periodoTexto, totalComEssaReserva, limiteMaximo);
    }

    if (totalComEssaReserva >= limiteMaximo) {
      await notificarLotacaoAtingida(admin, accountId, periodoTexto);
    }
  }

  return { ok: true, mensagem: mensagemConfirmada, reservaId: gravacao.reserva_id ?? undefined, config };
}

/** Separado de `prepararConfirmacaoDeReserva` de propósito — ver comentário lá em cima. */
export async function sincronizarComPlanilha(admin: Admin, config: any, reservaId: string, dados: any) {
  const idDaPlanilha = config?.google_sheet_id;
  if (!idDaPlanilha) return;

  // Modo "horário livre": dados.periodo guarda o próprio horário digitado (ex: "20:00") — mostra
  // literal na planilha, em vez de deixar a coluna vazia (só Almoço/Jantar tinham tradução antes).
  const periodoTexto =
    dados.periodo === "almoco" ? "Almoço" : dados.periodo === "jantar" ? "Jantar" : dados.periodo ?? "";

  const escreveuNaPlanilha = await adicionarLinhaNaPlanilha(idDaPlanilha, [
    dados.nome ?? "",
    dados.username ?? "",
    String(dados.quantidade_pessoas ?? ""),
    dados.whatsapp ?? "",
    dados.data_reserva_br ?? "",
    periodoTexto,
    formatarDataHoraBR(new Date()),
  ]);

  if (escreveuNaPlanilha) {
    await admin.from("chatbot_reservations").update({ sheet_sincronizado: true }).eq("id", reservaId);
  }
}

/**
 * Soma quantas pessoas já estão em reservas CONFIRMADAS (as únicas que existem em
 * chatbot_reservations — a tabela só recebe uma linha depois que o cliente confirma no fim do
 * fluxo) pra uma data específica. Usada pra checar capacidade: o limite máximo configurado é por
 * dia+período no modo de sempre (almoço e jantar contam à parte, cada um com o mesmo teto) — `null`
 * em `periodo` soma o DIA INTEIRO em vez de filtrar por período, usado pelo modo "horário livre"
 * (lotação única pro dia, sem separar por horário).
 */
export async function somaPessoasReservadas(
  admin: Admin,
  accountId: string,
  dataReserva: string,
  periodo: string | null
): Promise<number> {
  let query = admin
    .from("chatbot_reservations")
    .select("quantidade_pessoas")
    .eq("account_id", accountId)
    .eq("data_reserva", dataReserva);

  if (periodo) query = query.eq("periodo", periodo);

  const { data, error } = await query;

  if (error) throw error;

  return (data ?? []).reduce((soma, linha) => soma + (linha.quantidade_pessoas ?? 0), 0);
}

/** Capacidade máxima pro período pedido — `reserva_limite_maximo` é o valor do Almoço (e também o
 * de fallback pro Jantar, se a conta ainda não configurou um valor separado pra ele em
 * `reserva_limite_maximo_jantar` — assim ninguém perde a capacidade que já tinha antes dessa
 * separação existir, só de não ter mexido na configuração ainda). */
export function limiteMaximoDoPeriodo(
  config: { reserva_limite_maximo?: number | null; reserva_limite_maximo_jantar?: number | null } | null | undefined,
  periodo: string | undefined
): number | undefined {
  if (periodo === "jantar") {
    return config?.reserva_limite_maximo_jantar ?? config?.reserva_limite_maximo ?? undefined;
  }
  return config?.reserva_limite_maximo ?? undefined;
}

// "Regra de estouro" perto do limite máximo (pedida pelo Victor) — sem isso, uma reserva pra 2
// pessoas era recusada de cara com o limite em 59/60, mesmo faltando só 1 vaga, porque a soma
// bateria 61. Só dentro das últimas MARGEM_DE_PROXIMIDADE vagas antes do limite é que uma reserva
// que passaria dele ainda é aceita — e mesmo assim, só se o quanto ultrapassa não passar de
// MARGEM_DE_ESTOURO. Longe do limite, a regra de sempre continua valendo sem nenhuma folga.
const MARGEM_DE_PROXIMIDADE_DO_LIMITE = 3;
const MARGEM_DE_ESTOURO_DO_LIMITE = 2;

export function cabeNoLimite(jaReservado: number, quantidade: number, limiteMaximo: number): boolean {
  const totalDepois = jaReservado + quantidade;
  if (totalDepois <= limiteMaximo) return true;

  const pertoDoLimite = jaReservado >= limiteMaximo - MARGEM_DE_PROXIMIDADE_DO_LIMITE;
  const dentroDaMargemDeEstouro = totalDepois <= limiteMaximo + MARGEM_DE_ESTOURO_DO_LIMITE;
  return pertoDoLimite && dentroDaMargemDeEstouro;
}

export async function buscarConfig(admin: Admin, accountId: string) {
  const resultado = await admin
    .from("chatbot_account_settings")
    .select(
      "chatbot_direct_habilitado, palavra_chave_reserva, palavra_chave_alterar_reserva, alteracao_cutoff_horario, reserva_habilitada, reserva_pausa_ativa, reserva_pausa_mensagem, reserva_regras_texto, reserva_mensagem_limite_maximo, reserva_limite_maximo, reserva_limite_maximo_jantar, reserva_cutoff_horario, google_sheet_id, reserva_msg_inicial, reserva_msg_pergunta_data, reserva_msg_pergunta_periodo, reserva_msg_pergunta_pessoas, reserva_msg_pergunta_whatsapp, reserva_msg_confirmada, reserva_msg_recusada, reserva_datas_bloqueadas, reserva_modo, reserva_horarios, reserva_periodo_almoco_habilitado, reserva_periodo_jantar_habilitado, reserva_dias_fechados, reserva_recuperacao_habilitada, reserva_lista_espera_habilitada"
    )
    .eq("account_id", accountId)
    .maybeSingle();

  // Chamado em quase toda etapa do fluxo de reserva pra buscar cutoff/mensagens/regras — se essa
  // busca falhar (rede, RLS, etc.), quem chama nunca fica sabendo (só recebe `config: undefined` e
  // segue com os textos padrão). Antes isso passava em silêncio total; agora ao menos fica no log.
  if (resultado.error) {
    console.error("Falha ao buscar configuração de reserva da conta:", resultado.error);
  }

  return resultado;
}

async function encerrarConversa(admin: Admin, conversaId: string) {
  await admin.from("chatbot_conversations").delete().eq("id", conversaId);
}

// --- Interpretação de respostas (o que é dito em texto livre fica em entenderReserva.ts) ---

/**
 * Quais períodos essa conta realmente oferece — pedido do Victor (01/12/2026): lugar que só abre
 * à noite (ex: Road) não deveria nem ser perguntado "almoço ou jantar?", já que almoço nunca é uma
 * opção de verdade pra ele. Só vale no modo "Por período" (`reserva_modo !== "horario"`) — o modo
 * "Por horário livre" (ex: Stop Bike) já não usa Almoço/Jantar nenhum, essas colunas não entram
 * nele. As duas colunas nascem `true` (ver migration) — conta antiga, sem nunca ter mexido nisso,
 * continua oferecendo os dois exatamente como sempre ofereceu. Nunca devolve os dois desligados:
 * se por algum motivo isso acontecer (não deveria, a tela de configuração não deixa desmarcar os
 * dois), trata como se nenhuma preferência tivesse sido salva e oferece os dois — mais seguro que
 * travar o fluxo de reserva inteiro de uma conta por causa de um estado impossível.
 */
export function periodosHabilitadosDaConta(
  config:
    | { reserva_periodo_almoco_habilitado?: boolean | null; reserva_periodo_jantar_habilitado?: boolean | null }
    | null
    | undefined
): Array<"almoco" | "jantar"> {
  const almoco = config?.reserva_periodo_almoco_habilitado !== false;
  const jantar = config?.reserva_periodo_jantar_habilitado !== false;
  if (!almoco && !jantar) return ["almoco", "jantar"];
  return [...(almoco ? (["almoco"] as const) : []), ...(jantar ? (["jantar"] as const) : [])];
}

/** Desistência digitada em qualquer etapa. "Não quero cancelar" não é uma. */
const DESISTE = new RegExp(
  "^(?:cancel(?:a|ar|e)|desmarc(?:a|ar)|desist(?:ir|o|i)|parar|encerrar|sair)\\b|" +
    "^(?:(?:nao,|oi|ola|eu|quero|queria|gostaria de|preciso|vou|pode|por favor|por gentileza)\\W+)+(?:cancelar|desmarcar|desistir)\\b|" +
    "^(?:nao (?:quero|vou|vamos|precisa) mais|deixa pra la|mudei de ideia)\\W*$"
);

function ehPedidoDeCancelamento(texto: string | undefined): boolean {
  return DESISTE.test(normalizar((texto ?? "").trim()));
}

function interpretarSimNao(payload: string | undefined, texto: string | undefined): boolean | null {
  if (payload === RESERVA_CONFIRMAR_SIM) return true;
  if (payload === RESERVA_CONFIRMAR_NAO) return false;

  const t = texto ? normalizar(texto) : "";
  if (!t) return null;
  // "Pode ser mais cedo?" e "isso não" não são um sim.
  if (/^(?:s+i*m*|ok|confirm\w*|pode (?:sim|confirmar|reservar|marcar|fechar))\b|^pode(?: ser)?\W*$|^(?:👍|👌|✅)/.test(t)) return true;
  if (/^(?:(?:e )?(?:isso|essa?)|exato|cert[oa]|certinho|correto|claro|perfeito|beleza|fechado|combinado)\b(?!.*\bnao\b)/.test(t)) return true;
  if (/^(nao|n|cancela|cancelar)\b/.test(t)) return false;
  return null;
}

// --- Data/hora em São Paulo, sem depender de biblioteca externa ---

type DataSimples = { ano: number; mes: number; dia: number };

export function agoraEmSaoPaulo(): DataSimples & { hora: number; minuto: number } {
  const partes = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date());

  const obter = (tipo: string) => partes.find((p) => p.type === tipo)?.value ?? "0";

  return {
    ano: parseInt(obter("year"), 10),
    mes: parseInt(obter("month"), 10),
    dia: parseInt(obter("day"), 10),
    hora: parseInt(obter("hour"), 10),
    minuto: parseInt(obter("minute"), 10),
  };
}

export function somarDias({ ano, mes, dia }: DataSimples, quantidade: number): DataSimples {
  const data = new Date(Date.UTC(ano, mes - 1, dia));
  data.setUTCDate(data.getUTCDate() + quantidade);
  return { ano: data.getUTCFullYear(), mes: data.getUTCMonth() + 1, dia: data.getUTCDate() };
}

export function paraISO({ ano, mes, dia }: DataSimples): string {
  return `${ano}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
}

export function paraDataSimplesDeISO(dataISO: string): DataSimples {
  const [ano, mes, dia] = dataISO.split("-").map((v) => parseInt(v, 10));
  return { ano, mes, dia };
}

export function formatarDataBR({ ano, mes, dia }: DataSimples): string {
  return `${String(dia).padStart(2, "0")}/${String(mes).padStart(2, "0")}/${ano}`;
}

function formatarDataHoraBR(data: Date): string {
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    dateStyle: "short",
    timeStyle: "short",
  }).format(data);
}

// --- Datas bloqueadas (feriados, dias fechados etc.), cadastradas por conta em texto livre ---

/**
 * Confere se uma data (formato ISO "AAAA-MM-DD") está na lista de datas bloqueadas cadastrada
 * pela conta. `datasBloqueadasTexto` vem direto do campo de configuração (texto livre, dias
 * separados por vírgula, aceitando intervalo com um traço entre duas datas) — ver
 * `parseDatasBloqueadas`.
 */
export function estaBloqueada(dataISO: string, datasBloqueadasTexto: string | null | undefined): boolean {
  if (!datasBloqueadasTexto?.trim()) return false;
  return parseDatasBloqueadas(datasBloqueadasTexto).has(dataISO);
}

/**
 * Interpreta o texto cadastrado em "Bloquear datas específicas": dias separados por vírgula, no
 * formato dia/mês/ano completo (ex: "25/12/2026, 31/12/2026"), aceitando também um intervalo
 * fechado usando um traço entre duas datas (ex: "24/12/2026-26/12/2026" bloqueia os 3 dias).
 * Trechos que não batem com nenhum desses formatos são ignorados, sem quebrar o resto da lista.
 */
export function parseDatasBloqueadas(texto: string): Set<string> {
  const resultado = new Set<string>();
  const partes = texto.split(",").map((p) => p.trim()).filter(Boolean);

  for (const parte of partes) {
    const ladosDoIntervalo = parte.split("-").map((p) => p.trim()).filter(Boolean);

    if (ladosDoIntervalo.length === 2) {
      const inicio = parseDataBRCompleta(ladosDoIntervalo[0]);
      const fim = parseDataBRCompleta(ladosDoIntervalo[1]);
      if (inicio && fim) {
        let cursor = inicio;
        let seguranca = 0;
        while (seguranca < 366) {
          resultado.add(paraISO(cursor));
          if (paraISO(cursor) === paraISO(fim)) break;
          cursor = somarDias(cursor, 1);
          seguranca++;
        }
        continue;
      }
    }

    const unica = parseDataBRCompleta(parte);
    if (unica) resultado.add(paraISO(unica));
  }

  return resultado;
}

/** Data no formato dia/mês/ano COMPLETO (ano com 4 dígitos sempre obrigatório). */
function parseDataBRCompleta(texto: string): DataSimples | null {
  const match = texto.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (!match) return null;

  const dia = parseInt(match[1], 10);
  const mes = parseInt(match[2], 10);
  const ano = parseInt(match[3], 10);
  if (dia < 1 || dia > 31 || mes < 1 || mes > 12) return null;

  return { ano, mes, dia };
}

export function passouDoCutoff(cutoff: string | null, horaAtual: number, minutoAtual: number): boolean {
  if (!cutoff) return false;
  const [horaCutoff, minutoCutoff] = cutoff.split(":").map((v) => parseInt(v, 10));
  if (Number.isNaN(horaCutoff)) return false;
  return horaAtual > horaCutoff || (horaAtual === horaCutoff && minutoAtual >= (minutoCutoff || 0));
}

function normalizar(texto: string): string {
  return texto
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "");
}
