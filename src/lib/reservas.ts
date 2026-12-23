import { criarClienteAdmin } from "@/lib/supabase/admin";
import {
  buscarPerfilDoCliente,
  enviarMensagemDirect,
  enviarMensagemComBotoes,
} from "@/lib/metaMessaging";
import { adicionarLinhaNaPlanilha } from "@/lib/googleSheets";
import { encerrarEspera, entrarNaListaDeEspera, interpretarRespostaDaEspera } from "@/lib/listaDeEspera";
import { notificarNovaReserva, notificarLotacaoAtingida, notificarLotacaoParcial } from "@/lib/notificacoesAdmin";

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
const RESERVA_PERIODO_ALMOCO = "RESERVA_PERIODO_ALMOCO";
const RESERVA_PERIODO_JANTAR = "RESERVA_PERIODO_JANTAR";
const RESERVA_CONFIRMAR_SIM = "RESERVA_CONFIRMAR_SIM";
const RESERVA_CONFIRMAR_NAO = "RESERVA_CONFIRMAR_NAO";
const RESERVA_ESPERA_SIM = "RESERVA_ESPERA_SIM";
const RESERVA_ESPERA_NAO = "RESERVA_ESPERA_NAO";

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

/** Só vale no modo "Por período" — no modo "Por horário livre" quem decide dia fechado é
 * `reserva_horarios` (ver janelaDoDiaDaSemana), não essa coluna. */
function diaFechadoNoModoPeriodo(
  config: { reserva_modo?: string | null; reserva_dias_fechados?: number[] | null } | null | undefined,
  dataISO: string
): boolean {
  if (config?.reserva_modo === "horario") return false;
  return diaDaSemanaFechado(config?.reserva_dias_fechados, dataISO);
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

// Anexada em toda mensagem de "não entendi" do fluxo — deixa claro que dá pra sair a qualquer
// momento (ver `ehPedidoDeCancelamento`), em vez de só repetir a pergunta sem dar opção nenhuma
// pra quem mudou de ideia ou perguntou outra coisa sem querer mais continuar a reserva.
const SUGESTAO_DE_CANCELAR = ' Se preferir, digite "cancelar" pra encerrar essa reserva.';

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
  const variacoes = config?.reserva_habilitada
    ? (config?.palavra_chave_reserva ?? "")
        .split(",")
        .map((v: string) => normalizar(v.trim()))
        .filter((v: string) => v.length > 0)
    : [];

  return variacoes.length > 0 && !!textoDaMensagem && variacoes.some((v) => normalizar(textoDaMensagem).includes(v));
}

/**
 * Ponto de entrada, chamado pelo webhook ANTES da checagem de palavra-chave comum. Devolve
 * `true` quando tratou a mensagem (o webhook para por ali), `false` quando não tem nada a ver
 * com reserva (o webhook segue pro caminho normal de palavra-chave/Gemini).
 */
export async function processarMensagemDeReserva(
  admin: Admin,
  conta: Conta,
  idDoCliente: string,
  mensagem: any
): Promise<boolean> {
  const textoDaMensagem: string | undefined =
    typeof mensagem?.text === "string" ? mensagem.text : undefined;
  const payloadDoBotao: string | undefined = mensagem?.quick_reply?.payload;

  const { data: config, error: erroAoBuscarConfig } = await admin
    .from("chatbot_account_settings")
    .select(
      "palavra_chave_reserva, reserva_habilitada, reserva_pausa_ativa, reserva_pausa_mensagem, reserva_cutoff_horario, reserva_msg_inicial, reserva_msg_pergunta_data, reserva_datas_bloqueadas, palavra_chave_alterar_reserva, alteracao_cutoff_horario, reserva_modo, reserva_dias_fechados"
    )
    .eq("account_id", conta.id)
    .maybeSingle();

  if (erroAoBuscarConfig) throw erroAoBuscarConfig;

  // O campo "Palavra-chave da Reserva" aceita várias variações separadas por vírgula (ex: "reserva,
  // reservas, reservar") — igual ao campo de palavra-chave normal da aba Palavras-chave. Cada
  // variação é comparada separadamente contra a mensagem; basta UMA bater pra iniciar o fluxo.
  //
  // `reserva_habilitada` é o interruptor geral da função (botão "Ativar/Desativar reservas" em
  // /contas) — nem toda página conectada vai usar reserva, então desligada aqui bloqueia o início
  // do fluxo mesmo que uma palavra-chave tenha ficado configurada de antes.
  const variacoesDaPalavraChaveDeReserva = config?.reserva_habilitada
    ? (config?.palavra_chave_reserva ?? "")
        .split(",")
        .map((v: string) => normalizar(v.trim()))
        .filter((v: string) => v.length > 0)
    : [];

  const bateuPalavraChave =
    variacoesDaPalavraChaveDeReserva.length > 0 &&
    !!textoDaMensagem &&
    variacoesDaPalavraChaveDeReserva.some((variacao: string) => normalizar(textoDaMensagem).includes(variacao));

  // Intenção de ALTERAR uma reserva já existente (ex: "quero mudar minha reserva pra 9 pessoas") —
  // precisa bater a palavra-chave de reserva E uma palavra de alteração ao mesmo tempo, senão
  // "quero fazer uma reserva" (bate só a primeira) seria confundido com isso.
  const variacoesDeAlteracao = config?.reserva_habilitada
    ? (config?.palavra_chave_alterar_reserva || PALAVRAS_ALTERACAO_PADRAO)
        .split(",")
        .map((v: string) => normalizar(v.trim()))
        .filter((v: string) => v.length > 0)
    : [];

  const bateuIntencaoDeAlterar =
    variacoesDeAlteracao.length > 0 &&
    bateuPalavraChave &&
    !!textoDaMensagem &&
    variacoesDeAlteracao.some((variacao: string) => normalizar(textoDaMensagem).includes(variacao));

  const { data: conversaEncontrada, error: erroAoBuscarConversa } = await admin
    .from("chatbot_conversations")
    .select("id, fluxo_atual, etapa_atual, dados_coletados, atualizado_em")
    .eq("account_id", conta.id)
    .eq("instagram_scoped_id", idDoCliente)
    .in("fluxo_atual", ["reserva", "alterar_reserva"])
    .maybeSingle();

  if (erroAoBuscarConversa) throw erroAoBuscarConversa;

  let conversa = conversaEncontrada;
  const bateuAlgumaPalavraChave = bateuPalavraChave || bateuIntencaoDeAlterar;

  if (
    conversa &&
    !bateuAlgumaPalavraChave &&
    Date.now() - new Date(conversa.atualizado_em).getTime() > TIMEOUT_CONVERSA_ABANDONADA_MS
  ) {
    await admin.from("chatbot_conversations").delete().eq("id", conversa.id);
    conversa = null;
  }

  // Checada ANTES da palavra-chave de reserva normal: como "mudar minha reserva" também contém a
  // palavra "reserva", sem essa prioridade o código abaixo recomeçaria uma reserva NOVA do zero em
  // vez de editar a que já existe.
  if (bateuIntencaoDeAlterar && conversa?.fluxo_atual !== "alterar_reserva") {
    if (conversa) {
      await admin.from("chatbot_conversations").delete().eq("id", conversa.id);
    }
    await iniciarFluxoDeAlteracao(admin, conta, idDoCliente, config?.alteracao_cutoff_horario ?? null);
    return true;
  }

  if (bateuPalavraChave) {
    // Bateu a palavra-chave — começa (ou recomeça do zero, se já tinha uma reserva pela metade;
    // ex: a pessoa desistiu e quer começar de novo).
    if (conversa) {
      await admin.from("chatbot_conversations").delete().eq("id", conversa.id);
    }

    if (config?.reserva_pausa_ativa) {
      const mensagemDePausa =
        config.reserva_pausa_mensagem?.trim() ||
        "No momento não estamos aceitando novas reservas por aqui. Assim que reabrirmos, avisamos por aqui.";
      await enviarMensagemDirect(conta.access_token, idDoCliente, mensagemDePausa);
      return true;
    }

    await iniciarFluxo(
      admin,
      conta,
      idDoCliente,
      config?.reserva_cutoff_horario ?? null,
      config?.reserva_msg_inicial ?? null,
      config?.reserva_msg_pergunta_data ?? null,
      config?.reserva_datas_bloqueadas ?? null,
      config?.reserva_modo !== "horario" ? config?.reserva_dias_fechados ?? null : null
    );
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
    await continuarFluxoDeAlteracao(admin, conta, idDoCliente, conversa, textoDaMensagem);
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
    await continuarFluxo(admin, conta, idDoCliente, conversa, textoDaMensagem, payloadDoBotao);
    return true;
  }

  return false;
}

/**
 * Fluxo separado (mais curto) pra quando o cliente já tem uma reserva e quer só mudar a
 * quantidade de pessoas — nunca a data (decisão de negócio: outro dia é reserva nova). Assume que
 * a pessoa tem no máximo UMA reserva futura em aberto (confirmado que é sempre assim na prática) e
 * pega a mais próxima; se um dia isso deixar de ser verdade, o pior caso é editar a reserva errada
 * (mais próxima) em vez de travar — aceitável, e visível no log de alterações.
 */
async function iniciarFluxoDeAlteracao(
  admin: Admin,
  conta: Conta,
  idDoCliente: string,
  cutoffAlteracao: string | null
) {
  const agora = agoraEmSaoPaulo();
  const hojeISO = paraISO(agora);

  const { data: reserva, error: erroAoBuscarReserva } = await admin
    .from("chatbot_reservations")
    .select("id, data_reserva, periodo, quantidade_pessoas")
    .eq("account_id", conta.id)
    .eq("instagram_scoped_id", idDoCliente)
    .gte("data_reserva", hojeISO)
    .order("data_reserva", { ascending: true })
    .limit(1)
    .maybeSingle();

  if (erroAoBuscarReserva) {
    console.error("Falha ao buscar reserva pra alteração:", erroAoBuscarReserva);
  }

  if (!reserva) {
    await enviarMensagemDirect(
      conta.access_token,
      idDoCliente,
      "Não encontrei nenhuma reserva em aberto no seu nome por aqui. Se quiser fazer uma nova, é só chamar."
    );
    return;
  }

  const ehHoje = reserva.data_reserva === hojeISO;
  if (ehHoje && passouDoCutoff(cutoffAlteracao, agora.hora, agora.minuto)) {
    await enviarMensagemDirect(
      conta.access_token,
      idDoCliente,
      "Não dá mais pra alterar a quantidade de pessoas por aqui pra hoje — pode avisar a equipe direto na chegada."
    );
    return;
  }

  await admin.from("chatbot_conversations").insert({
    account_id: conta.id,
    instagram_scoped_id: idDoCliente,
    fluxo_atual: "alterar_reserva",
    etapa_atual: "aguardando_quantidade",
    dados_coletados: { reservaId: reserva.id, quantidadeAtual: reserva.quantidade_pessoas ?? 0 },
    atualizado_em: new Date().toISOString(),
  });

  const dataFormatada = formatarDataBR(paraDataSimplesDeISO(reserva.data_reserva));
  const periodoTexto = reserva.periodo === "almoco" ? " (almoço)" : reserva.periodo === "jantar" ? " (jantar)" : "";

  await enviarMensagemDirect(
    conta.access_token,
    idDoCliente,
    `Sua reserva de ${dataFormatada}${periodoTexto} está pra ${reserva.quantidade_pessoas ?? "?"} pessoa(s). ` +
      `Pra quantas pessoas você quer mudar?` +
      SUGESTAO_DE_CANCELAR
  );
}

async function continuarFluxoDeAlteracao(
  admin: Admin,
  conta: Conta,
  idDoCliente: string,
  conversa: { id: string; dados_coletados: any },
  textoDaMensagem: string | undefined
) {
  // Mesmo motivo do guard em continuarFluxo (ver comentário lá): mensagem sem texto nenhum (áudio,
  // imagem, reação, etc.) não é uma resposta de verdade — ignora, em vez de reenviar "não consegui
  // entender" à toa.
  if (!textoDaMensagem) return;

  if (ehPedidoDeCancelamento(textoDaMensagem)) {
    await enviarMensagemDirect(conta.access_token, idDoCliente, "Sem problema, não mudei nada na sua reserva.");
    await encerrarConversa(admin, conversa.id);
    return;
  }

  const novaQuantidade = interpretarQuantidade(textoDaMensagem);
  if (!novaQuantidade) {
    await enviarMensagemDirect(
      conta.access_token,
      idDoCliente,
      "Não consegui entender — pode me dizer só o número de pessoas?" + SUGESTAO_DE_CANCELAR
    );
    return;
  }

  const dados = conversa.dados_coletados ?? {};
  const [{ data: config }, { data: reserva }] = await Promise.all([
    buscarConfig(admin, conta.id),
    admin.from("chatbot_reservations").select("periodo").eq("id", dados.reservaId).maybeSingle(),
  ]);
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
        ? `Não temos mais lugares pra ${novaQuantidade} pessoas nesse dia. Sua reserva continua valendo pra ${resultado.anterior} pessoa(s).`
        : "Não encontrei mais essa reserva por aqui. Se quiser fazer uma nova, é só chamar."
    );
    await encerrarConversa(admin, conversa.id);
    return;
  }

  await ajustarTotalAcumulado(admin, conta.id, 0, novaQuantidade - (resultado.anterior ?? novaQuantidade));

  await enviarMensagemDirect(
    conta.access_token,
    idDoCliente,
    `Prontinho, atualizei sua reserva pra ${novaQuantidade} pessoa(s).`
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

async function iniciarFluxo(
  admin: Admin,
  conta: Conta,
  idDoCliente: string,
  cutoff: string | null,
  mensagemInicial: string | null,
  mensagemPerguntaData: string | null,
  datasBloqueadasTexto: string | null,
  diasFechados: number[] | null
) {
  const perfil = await buscarPerfilDoCliente(conta.access_token, idDoCliente);

  await admin.from("chatbot_conversations").insert({
    account_id: conta.id,
    instagram_scoped_id: idDoCliente,
    fluxo_atual: "reserva",
    etapa_atual: "data",
    dados_coletados: { nome: perfil.nome, username: perfil.username },
    atualizado_em: new Date().toISOString(),
  });

  // Saudação inicial — só existe se a conta tiver configurado uma (campo opcional). Sem ela, o
  // fluxo começa direto na pergunta da data, exatamente como sempre funcionou.
  const saudacao = mensagemInicial?.trim();
  if (saudacao) {
    await enviarMensagemDirect(conta.access_token, idDoCliente, saudacao);
  }

  await perguntarData(conta, idDoCliente, cutoff, mensagemPerguntaData, datasBloqueadasTexto, diasFechados);
}

async function perguntarData(
  conta: Conta,
  idDoCliente: string,
  cutoff: string | null,
  mensagemPergunta?: string | null,
  datasBloqueadasTexto?: string | null,
  diasFechados?: number[] | null
) {
  const agora = agoraEmSaoPaulo();
  const hojeFechadoPorHorario = passouDoCutoff(cutoff, agora.hora, agora.minuto);

  // Além do corte por horário, algumas datas específicas podem estar bloqueadas de propósito
  // (ex: feriado, dia fechado) — cadastradas em `reserva_datas_bloqueadas`. Se Hoje ou Amanhã
  // caírem numa data bloqueada, o botão correspondente nem aparece.
  const datasBloqueadas = datasBloqueadasTexto ? parseDatasBloqueadas(datasBloqueadasTexto) : null;
  const hojeBloqueadoPorData = !!datasBloqueadas?.has(paraISO(agora));
  const amanhaBloqueadaPorData = !!datasBloqueadas?.has(paraISO(somarDias(agora, 1)));

  // Dia da semana sempre fechado (ex: Bar do Rodi, domingo — ver diaDaSemanaFechado) — só chega
  // preenchido quando a conta está no modo "Por período" (quem chama já filtra isso).
  const hojeFechadoPorDiaSemana = diaDaSemanaFechado(diasFechados, paraISO(agora));
  const amanhaFechadaPorDiaSemana = diaDaSemanaFechado(diasFechados, paraISO(somarDias(agora, 1)));

  const esconderHoje = hojeFechadoPorHorario || hojeBloqueadoPorData || hojeFechadoPorDiaSemana;
  const esconderAmanha = amanhaBloqueadaPorData || amanhaFechadaPorDiaSemana;

  const botoes = [
    ...(esconderHoje ? [] : [{ titulo: "Hoje", payload: RESERVA_DATA_HOJE }]),
    ...(esconderAmanha ? [] : [{ titulo: "Amanhã", payload: RESERVA_DATA_AMANHA }]),
    { titulo: "Outro dia", payload: RESERVA_DATA_OUTRO },
  ];

  const opcoesTexto = botoes.map((b) => b.titulo).join(", ");
  const aviso = hojeFechadoPorHorario
    ? "Nossas reservas de hoje já encerraram, mas posso te ajudar pra outro dia. "
    : "";

  const perguntaBase =
    mensagemPergunta?.trim() ||
    `Pra qual dia você quer reservar? Toque num botão abaixo ou digite: ${opcoesTexto}.`;

  await enviarMensagemComBotoes(conta.access_token, idDoCliente, `${aviso}${perguntaBase}`, botoes);
}

async function perguntarPeriodo(
  conta: Conta,
  idDoCliente: string,
  mensagemPergunta: string | null | undefined,
  periodosHabilitados: Array<"almoco" | "jantar">
) {
  const texto = mensagemPergunta?.trim() || "É pro Almoço ou Jantar?";

  const botoes = [
    ...(periodosHabilitados.includes("almoco") ? [{ titulo: "Almoço", payload: RESERVA_PERIODO_ALMOCO }] : []),
    ...(periodosHabilitados.includes("jantar") ? [{ titulo: "Jantar", payload: RESERVA_PERIODO_JANTAR }] : []),
  ];

  await enviarMensagemComBotoes(conta.access_token, idDoCliente, texto, botoes);
}

/** Equivalente a `perguntarPeriodo`, só que pro modo "horário livre" — sem botões (o cliente
 * digita), já que a ideia desse modo é justamente deixar escolher qualquer horário, não só duas
 * opções fixas. Reaproveita o MESMO campo de mensagem configurável que o modo período usa
 * (`reserva_msg_pergunta_periodo`) — a tela de configuração mostra um ou outro, nunca os dois, já
 * que uma conta só está num modo por vez. */
async function perguntarHorarioLivre(conta: Conta, idDoCliente: string, mensagemPergunta?: string | null) {
  const texto = mensagemPergunta?.trim() || "Pra que horário você quer reservar? (ex: 20h, 20:00)";
  await enviarMensagemDirect(conta.access_token, idDoCliente, texto);
}

/** Depois que a data é escolhida (nos dois caminhos possíveis — Hoje/Amanhã ou data digitada),
 * decide a próxima pergunta: Almoço/Jantar no modo de sempre, ou o horário livre no modo novo. */
async function avancarParaPeriodoOuHorario(
  admin: Admin,
  conversa: { id: string },
  conta: Conta,
  idDoCliente: string,
  dados: any,
  config:
    | {
        reserva_modo?: string | null;
        reserva_msg_pergunta_periodo?: string | null;
        reserva_msg_pergunta_pessoas?: string | null;
        reserva_periodo_almoco_habilitado?: boolean | null;
        reserva_periodo_jantar_habilitado?: boolean | null;
      }
    | null
    | undefined
) {
  if (config?.reserva_modo === "horario") {
    await atualizarEtapa(admin, conversa.id, "horario_livre", dados);
    await perguntarHorarioLivre(conta, idDoCliente, config?.reserva_msg_pergunta_periodo);
    return;
  }

  const periodosHabilitados = periodosHabilitadosDaConta(config);

  if (periodosHabilitados.length === 1) {
    // Só um período oferecido (ex: Road, só jantar) — nem pergunta, já segue direto pra
    // quantidade de pessoas, exatamente como se a pessoa já tivesse respondido.
    dados.periodo = periodosHabilitados[0];
    await atualizarEtapa(admin, conversa.id, "pessoas", dados);
    const perguntaPessoas = config?.reserva_msg_pergunta_pessoas?.trim() || "Pra quantas pessoas é a reserva?";
    await enviarMensagemDirect(conta.access_token, idDoCliente, perguntaPessoas);
    return;
  }

  await atualizarEtapa(admin, conversa.id, "periodo", dados);
  await perguntarPeriodo(conta, idDoCliente, config?.reserva_msg_pergunta_periodo, periodosHabilitados);
}

async function continuarFluxo(
  admin: Admin,
  conta: Conta,
  idDoCliente: string,
  conversa: { id: string; etapa_atual: string; dados_coletados: any },
  textoDaMensagem: string | undefined,
  payloadDoBotao: string | undefined
) {
  const dados = conversa.dados_coletados ?? {};

  // Sem payload de botão E sem texto — a pessoa mandou algo que não é resposta nenhuma (áudio,
  // imagem, story, figurinha, uma reação de coração numa mensagem nossa, etc.). Bug real visto em
  // produção (29/09/2026): isso caía direto no switch abaixo como se fosse uma "resposta não
  // reconhecida", e a etapa de confirmação reenviava os botões "Posso confirmar?" de novo — que,
  // chegando segundos depois da primeira vez, parecia (e depois é registrado como) uma duplicata
  // pro cliente, mesmo sem ele ter feito nada duas vezes. Ignora silenciosamente, igual o chatbot
  // normal (palavra-chave/Gemini) já faz pra mensagem sem texto — nenhuma etapa do fluxo de reserva
  // deveria reagir a um "não-conteúdo" desses.
  if (!textoDaMensagem && !payloadDoBotao) return;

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
        p_conversa_id: conversa.id,
        p_assinatura: assinaturaDestaMensagem,
        p_janela_segundos: JANELA_DUPLICATA_SEGUNDOS,
      }
    );

    if (erroAoMarcarAssinatura) throw erroAoMarcarAssinatura;
    if (!assinaturaMarcada) return;
  }

  // Deixa a pessoa desistir a qualquer momento do fluxo (menos na etapa de confirmação final, que
  // já trata "cancelar"/"não" com sua própria mensagem configurável de recusa, via
  // `interpretarSimNao` mais abaixo) — sem isso, quem decidisse não querer mais reservar no meio
  // do caminho ficaria preso respondendo pergunta que não quer mais responder, sem nenhum jeito de
  // sair a não ser esperar o fluxo expirar sozinho (1h) ou terminar à força.
  if (
    conversa.etapa_atual !== "confirmacao" &&
    conversa.etapa_atual !== "lista_espera" &&
    !payloadDoBotao &&
    ehPedidoDeCancelamento(textoDaMensagem)
  ) {
    const { data: config } = await buscarConfig(admin, conta.id);
    const mensagemCancelada =
      config?.reserva_msg_recusada?.trim() ||
      "Sem problema, cancelei a reserva por aqui. Se quiser começar de novo, é só chamar.";
    await enviarMensagemDirect(conta.access_token, idDoCliente, mensagemCancelada);
    await encerrarConversa(admin, conversa.id);
    return;
  }

  switch (conversa.etapa_atual) {
    case "data": {
      const { data: config } = await buscarConfig(admin, conta.id);
      const agora = agoraEmSaoPaulo();
      const hojeFechado = passouDoCutoff(config?.reserva_cutoff_horario ?? null, agora.hora, agora.minuto);

      const escolha = interpretarData(payloadDoBotao, textoDaMensagem, hojeFechado);

      if (escolha === "invalido") {
        await enviarMensagemDirect(
          conta.access_token,
          idDoCliente,
          (hojeFechado
            ? "Não entendi — pode ser Amanhã ou Outro dia?"
            : "Não entendi — pode ser Hoje, Amanhã ou Outro dia?") + SUGESTAO_DE_CANCELAR
        );
        return;
      }

      if (escolha === "outro") {
        await atualizarEtapa(admin, conversa.id, "data_customizada", dados);
        await enviarMensagemDirect(
          conta.access_token,
          idDoCliente,
          "Beleza, pra qual data? Pode escrever tipo 15/09."
        );
        return;
      }

      const dataEscolhida = escolha === "hoje" ? agora : somarDias(agora, 1);
      const dataEscolhidaISO = paraISO(dataEscolhida);

      if (estaBloqueada(dataEscolhidaISO, config?.reserva_datas_bloqueadas) || diaFechadoNoModoPeriodo(config, dataEscolhidaISO)) {
        await enviarMensagemDirect(
          conta.access_token,
          idDoCliente,
          "Não estamos aceitando reservas nesse dia — pode escolher outra data?"
        );
        // Pergunta de novo, já com os botões atualizados (Hoje/Amanhã somem se também
        // estiverem bloqueados) — assim a pessoa não bate na mesma data de novo sem querer.
        await perguntarData(
          conta,
          idDoCliente,
          config?.reserva_cutoff_horario ?? null,
          config?.reserva_msg_pergunta_data,
          config?.reserva_datas_bloqueadas,
          config?.reserva_modo !== "horario" ? config?.reserva_dias_fechados ?? null : null
        );
        return;
      }

      dados.data_reserva = dataEscolhidaISO;
      dados.data_reserva_br = formatarDataBR(dataEscolhida);
      await avancarParaPeriodoOuHorario(admin, conversa, conta, idDoCliente, dados, config);
      return;
    }

    case "data_customizada": {
      const { data: config } = await buscarConfig(admin, conta.id);
      const agora = agoraEmSaoPaulo();
      const dataLivre = textoDaMensagem ? parseDataLivre(textoDaMensagem, agora) : null;

      if (!dataLivre) {
        await enviarMensagemDirect(
          conta.access_token,
          idDoCliente,
          "Não consegui entender essa data — pode escrever no formato dia/mês, tipo 15/09?" +
            SUGESTAO_DE_CANCELAR
        );
        return;
      }

      const dataLivreISO = paraISO(dataLivre);

      // Pedido do Victor (09/10/2026): cliente digitou uma data com o ano por extenso (ex:
      // "09/09/2026") já passada esse ano, e como só tinha a checagem de bloqueada aqui, a reserva
      // seguiu em frente — ninguém notou na entrada porque o dia parecia "normal" na planilha/
      // painel. Sem ano, parseDataLivre já empurra pro ano seguinte sozinho (ver lá) — só o ano
      // explícito escapava dessa proteção. Mesma regra de "data < hoje" que a reserva externa
      // (/api/r/[slug]/reservar) já aplicava — agora os dois canais recusam igual.
      if (dataLivreISO < paraISO(agora)) {
        await enviarMensagemDirect(
          conta.access_token,
          idDoCliente,
          "Essa data já passou — pode escrever uma data a partir de hoje?" + SUGESTAO_DE_CANCELAR
        );
        return;
      }

      if (estaBloqueada(dataLivreISO, config?.reserva_datas_bloqueadas) || diaFechadoNoModoPeriodo(config, dataLivreISO)) {
        await enviarMensagemDirect(
          conta.access_token,
          idDoCliente,
          "Não estamos aceitando reservas nesse dia — pode tentar outra data?"
        );
        return;
      }

      dados.data_reserva = dataLivreISO;
      dados.data_reserva_br = formatarDataBR(dataLivre);
      await avancarParaPeriodoOuHorario(admin, conversa, conta, idDoCliente, dados, config);
      return;
    }

    case "horario_livre": {
      const { data: config } = await buscarConfig(admin, conta.id);
      const horarioLivre = textoDaMensagem ? parseHorarioLivre(textoDaMensagem) : null;

      if (!horarioLivre) {
        await enviarMensagemDirect(
          conta.access_token,
          idDoCliente,
          "Não consegui entender esse horário — pode escrever tipo 20h ou 20:00?" + SUGESTAO_DE_CANCELAR
        );
        return;
      }

      const janela = janelaDoDiaDaSemana(
        config?.reserva_horarios as JanelaHorarioDoDia[] | null | undefined,
        dados.data_reserva
      );

      if (!janela) {
        await enviarMensagemDirect(
          conta.access_token,
          idDoCliente,
          "Não estamos aceitando reserva nesse dia — pode escolher outra data?" + SUGESTAO_DE_CANCELAR
        );
        return;
      }

      const minutosPedidos = horarioLivre.h * 60 + horarioLivre.m;
      const minutosInicio = minutosDoDia(janela.inicio);
      const minutosFim = minutosDoDia(janela.fim);

      if (minutosPedidos < minutosInicio || minutosPedidos > minutosFim) {
        await enviarMensagemDirect(
          conta.access_token,
          idDoCliente,
          `Nosso horário pra esse dia é de ${janela.inicio} até ${janela.fim} — pode escolher um horário dentro dessa janela?` +
            SUGESTAO_DE_CANCELAR
        );
        return;
      }

      dados.periodo = formatarHoraMinuto(horarioLivre.h, horarioLivre.m);
      await atualizarEtapa(admin, conversa.id, "pessoas", dados);

      const perguntaPessoas = config?.reserva_msg_pergunta_pessoas?.trim() || "Pra quantas pessoas é a reserva?";
      await enviarMensagemDirect(conta.access_token, idDoCliente, perguntaPessoas);
      return;
    }

    case "periodo": {
      const { data: configPeriodo } = await buscarConfig(admin, conta.id);
      const periodosHabilitados = periodosHabilitadosDaConta(configPeriodo);
      const periodo = interpretarPeriodo(payloadDoBotao, textoDaMensagem);

      // Segunda checagem (além de avancarParaPeriodoOuHorario só oferecer os botões habilitados)
      // — cobre quem digita "almoço" na mão mesmo sem o botão aparecer, numa conta que desligou o
      // almoço.
      if (!periodo || !periodosHabilitados.includes(periodo)) {
        const opcoesTexto = periodosHabilitados.map((p) => (p === "almoco" ? "Almoço" : "Jantar")).join(" ou ");
        await enviarMensagemDirect(
          conta.access_token,
          idDoCliente,
          `Não entendi — é pro ${opcoesTexto}?` + SUGESTAO_DE_CANCELAR
        );
        return;
      }
      dados.periodo = periodo;
      await atualizarEtapa(admin, conversa.id, "pessoas", dados);

      const perguntaPessoas = configPeriodo?.reserva_msg_pergunta_pessoas?.trim() || "Pra quantas pessoas é a reserva?";
      await enviarMensagemDirect(conta.access_token, idDoCliente, perguntaPessoas);
      return;
    }

    case "pessoas": {
      const quantidade = interpretarQuantidade(textoDaMensagem);
      if (!quantidade) {
        await enviarMensagemDirect(
          conta.access_token,
          idDoCliente,
          "Não consegui entender — pode me dizer só o número de pessoas?" + SUGESTAO_DE_CANCELAR
        );
        return;
      }

      const { data: config } = await buscarConfig(admin, conta.id);
      const modoHorarioLivre = config?.reserva_modo === "horario";
      const limiteMaximo = limiteMaximoDoPeriodo(config, modoHorarioLivre ? undefined : dados.periodo);

      if (typeof limiteMaximo === "number") {
        // Capacidade é por dia+período no modo de sempre, cada período com o próprio limite
        // configurável (almoço e jantar podem ter números diferentes — ver limiteMaximoDoPeriodo)
        // — no modo "horário livre" é por DIA inteiro (ver comentário em
        // prepararConfirmacaoDeReserva), por isso `null` no lugar do período. Soma quem já está
        // confirmado em chatbot_reservations pra essa data(+período) MAIS a quantidade que essa
        // pessoa está pedindo agora. Recusa mesmo que ninguém tenha reservado ainda, se só o
        // pedido dela já estourar o limite sozinho.
        const jaReservado = await somaPessoasReservadas(
          admin,
          conta.id,
          dados.data_reserva,
          modoHorarioLivre ? null : dados.periodo
        );

        if (!cabeNoLimite(jaReservado, quantidade, limiteMaximo)) {
          const mensagem =
            config?.reserva_mensagem_limite_maximo?.trim() ||
            "Nossas reservas do dia já estão encerradas porque todas as mesas já foram preenchidas. Nosso atendimento será apenas por ordem de chegada.";
          await enviarMensagemDirect(conta.access_token, idDoCliente, mensagem);
          dados.quantidade_pessoas = quantidade;
          if (!(await oferecerListaDeEspera(admin, conta, idDoCliente, conversa.id, dados, config))) {
            await encerrarConversa(admin, conversa.id);
          }
          return;
        }
      }

      dados.quantidade_pessoas = quantidade;
      await atualizarEtapa(admin, conversa.id, "whatsapp", dados);

      const perguntaWhatsapp = config?.reserva_msg_pergunta_whatsapp?.trim() || "Qual o melhor WhatsApp pra contato?";
      await enviarMensagemDirect(conta.access_token, idDoCliente, perguntaWhatsapp);
      return;
    }

    case "whatsapp": {
      const whatsapp = textoDaMensagem?.trim();
      const digitos = whatsapp?.replace(/\D/g, "") ?? "";

      if (!whatsapp || digitos.length < 8) {
        await enviarMensagemDirect(
          conta.access_token,
          idDoCliente,
          "Não consegui entender — pode mandar o número de WhatsApp, com DDD?" + SUGESTAO_DE_CANCELAR
        );
        return;
      }

      dados.whatsapp = whatsapp;
      await atualizarEtapa(admin, conversa.id, "confirmacao", dados);

      const { data: config } = await buscarConfig(admin, conta.id);
      const regras = config?.reserva_regras_texto?.trim();
      // Modo "horário livre": dados.periodo já é o horário digitado (ex: "20:00") — mostra literal
      // no resumo. Bug real antes dessa checagem: qualquer periodo que não fosse "almoco" caía em
      // "jantar" por padrão, então o resumo de uma reserva por horário livre sempre dizia "jantar"
      // errado (nunca mostrava o horário de verdade).
      const periodoTexto =
        dados.periodo === "almoco" ? "almoço" : dados.periodo === "jantar" ? "jantar" : dados.periodo;

      // As Regras (texto livre, cadastrado por conta — pode ser bem longo) e o resumo da reserva
      // vão numa mensagem de texto simples, SEPARADA da mensagem com botão — mandar tudo junto
      // (resumo + pergunta + botões) deixava o resumo meio escondido/espremido dentro da mensagem
      // de botão. Assim o resumo aparece bem visível, e a mensagem com botão fica só com a
      // pergunta curta.
      if (regras) {
        await enviarMensagemDirect(conta.access_token, idDoCliente, regras);
      }

      await enviarMensagemDirect(
        conta.access_token,
        idDoCliente,
        `📋 Confirmando:\n${dados.quantidade_pessoas} pessoa(s), dia ${dados.data_reserva_br}, ${periodoTexto}.`
      );

      await enviarMensagemComBotoes(conta.access_token, idDoCliente, "Posso confirmar?", [
        { titulo: "Sim, confirmar", payload: RESERVA_CONFIRMAR_SIM },
        { titulo: "Não, cancelar", payload: RESERVA_CONFIRMAR_NAO },
      ]);
      return;
    }

    case "confirmacao": {
      const confirmou = interpretarSimNao(payloadDoBotao, textoDaMensagem);

      if (confirmou === null) {
        // Resposta não reconhecida — reenvia só os botões de novo (sem repetir texto explicando,
        // já que os botões já deixam claro o que fazer).
        await enviarMensagemComBotoes(conta.access_token, idDoCliente, "Posso confirmar?", [
          { titulo: "Sim, confirmar", payload: RESERVA_CONFIRMAR_SIM },
          { titulo: "Não, cancelar", payload: RESERVA_CONFIRMAR_NAO },
        ]);
        return;
      }

      if (!confirmou) {
        const { data: config } = await buscarConfig(admin, conta.id);
        const mensagemRecusada =
          config?.reserva_msg_recusada?.trim() ||
          "Sem problema, fica pra próxima! Se quiser reservar depois, é só chamar de novo.";
        await enviarMensagemDirect(conta.access_token, idDoCliente, mensagemRecusada);
        await encerrarConversa(admin, conversa.id);
        if (dados.da_lista_espera) await encerrarEspera(admin, conta.id, idDoCliente, dados.data_reserva, "desistiu");
        return;
      }

      const resultado = await finalizarReserva(admin, conta, idDoCliente, dados);
      if (resultado.lotado && (await oferecerListaDeEspera(admin, conta, idDoCliente, conversa.id, dados, resultado.config))) {
        return;
      }
      await encerrarConversa(admin, conversa.id);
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
        await encerrarConversa(admin, conversa.id);
        await encerrarEspera(admin, conta.id, idDoCliente, dados.data_reserva, "desistiu");
        return;
      }

      if (!dados.whatsapp) {
        await atualizarEtapa(admin, conversa.id, "lista_espera_whatsapp", dados);
        await enviarMensagemDirect(
          conta.access_token,
          idDoCliente,
          "Combinado! Qual o seu WhatsApp, com DDD? Se eu não conseguir te chamar por aqui, a equipe te avisa por lá."
        );
        return;
      }

      await concluirEntradaNaEspera(admin, conta, idDoCliente, conversa.id, dados);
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
      await concluirEntradaNaEspera(admin, conta, idDoCliente, conversa.id, dados);
      return;
    }

    default: {
      // Etapa desconhecida (não deveria acontecer) — encerra o fluxo pra não travar a conversa
      // num estado sem saída.
      await encerrarConversa(admin, conversa.id);
      return;
    }
  }
}

/** "4 pessoa(s), dia 27/12/2026, jantar" (ou o horário, no modo livre). */
export function resumoDaReserva(dados: any): string {
  const periodo = dados.periodo === "almoco" ? "almoço" : dados.periodo;
  return `${dados.quantidade_pessoas} pessoa(s), dia ${dados.data_reserva_br}${periodo ? `, ${periodo}` : ""}`;
}

/** Lista ligada e o grupo caberia na casa vazia (maior que isso, nunca abriria vaga). */
export function aceitaListaDeEspera(config: any, periodo: string | null | undefined, pessoas: number): boolean {
  if (!config || config.reserva_lista_espera_habilitada === false) return false;
  const limite = limiteMaximoDoPeriodo(config, config.reserva_modo === "horario" ? undefined : periodo ?? undefined);
  return typeof limite === "number" && cabeNoLimite(0, pessoas, limite);
}

/** Período lotado: oferece aviso se abrir vaga. Devolve false quando não cabe oferecer. */
async function oferecerListaDeEspera(
  admin: Admin,
  conta: Conta,
  idDoCliente: string,
  conversaId: string,
  dados: any,
  config: any
): Promise<boolean> {
  if (!dados.data_reserva || !aceitaListaDeEspera(config, dados.periodo, dados.quantidade_pessoas)) return false;

  await atualizarEtapa(admin, conversaId, "lista_espera", dados);
  await enviarMensagemComBotoes(conta.access_token, idDoCliente, "Se abrir uma vaga nesse dia, quer que eu te avise?", [
    { titulo: "Sim, me avise", payload: RESERVA_ESPERA_SIM },
    { titulo: "Não, obrigado", payload: RESERVA_ESPERA_NAO },
  ]);
  return true;
}

async function concluirEntradaNaEspera(admin: Admin, conta: Conta, idDoCliente: string, conversaId: string, dados: any) {
  const entrou = await entrarNaListaDeEspera(admin, conta.id, idDoCliente, dados);
  await enviarMensagemDirect(
    conta.access_token,
    idDoCliente,
    entrou
      ? `Pronto, você está na lista de espera: ${resumoDaReserva(dados)}. Se abrir uma vaga, a gente te avisa. Ainda não é uma reserva confirmada, tá?`
      : "Deu um probleminha aqui pra te colocar na lista — pode tentar de novo em alguns minutos?"
  );
  await encerrarConversa(admin, conversaId);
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
  if (dados.data_reserva && !dataAindaAceitaReserva(config, dados.data_reserva, dados.periodo)) return false;

  const token = conta.access_token;
  const perguntas: Record<string, () => Promise<unknown>> = {
    data: () =>
      perguntarData(
        conta,
        idDoCliente,
        config.reserva_cutoff_horario ?? null,
        config.reserva_msg_pergunta_data,
        config.reserva_datas_bloqueadas,
        config.reserva_modo !== "horario" ? config.reserva_dias_fechados ?? null : null
      ),
    data_customizada: () => enviarMensagemDirect(token, idDoCliente, "Pra qual data você quer reservar? Pode escrever tipo 15/09."),
    horario_livre: () => perguntarHorarioLivre(conta, idDoCliente, config.reserva_msg_pergunta_periodo),
    periodo: () => perguntarPeriodo(conta, idDoCliente, config.reserva_msg_pergunta_periodo, periodosHabilitadosDaConta(config)),
    pessoas: () =>
      enviarMensagemDirect(token, idDoCliente, config.reserva_msg_pergunta_pessoas?.trim() || "Pra quantas pessoas é a reserva?"),
    whatsapp: () =>
      enviarMensagemDirect(token, idDoCliente, config.reserva_msg_pergunta_whatsapp?.trim() || "Qual o melhor WhatsApp pra contato?"),
    confirmacao: () => pedirConfirmacao(conta, idDoCliente, dados),
  };
  const perguntar = perguntas[conversa.etapa_atual];
  if (!perguntar || !(await reivindicar())) return false;

  await enviarMensagemDirect(token, idDoCliente, TEXTO_DE_RESERVA_PARADA);
  await perguntar();
  return true;
}

export async function pedirConfirmacao(conta: Conta, idDoCliente: string, dados: any) {
  await enviarMensagemComBotoes(conta.access_token, idDoCliente, `${resumoDaReserva(dados)}. Posso confirmar?`, [
    { titulo: "Sim, confirmar", payload: RESERVA_CONFIRMAR_SIM },
    { titulo: "Não, cancelar", payload: RESERVA_CONFIRMAR_NAO },
  ]);
}

/** O dia não passou, não está bloqueado/fechado e, se for hoje, ainda dá tempo de reservar. */
export function dataAindaAceitaReserva(config: any, dataISO: string, periodo?: string | null): boolean {
  const agora = agoraEmSaoPaulo();
  const hoje = paraISO(agora);
  if (dataISO < hoje) return false;
  if (estaBloqueada(dataISO, config?.reserva_datas_bloqueadas) || diaFechadoNoModoPeriodo(config, dataISO)) return false;
  if (dataISO > hoje) return true;
  if (passouDoCutoff(config?.reserva_cutoff_horario ?? null, agora.hora, agora.minuto)) return false;
  if (periodo === "almoco") return agora.hora < 14;
  if (periodo && /^\d{2}:\d{2}$/.test(periodo)) return minutosDoDia(periodo) > agora.hora * 60 + agora.minuto;
  return agora.hora < 20;
}

async function finalizarReserva(
  admin: Admin,
  conta: Conta,
  idDoCliente: string,
  dados: any
): Promise<{ lotado: boolean; config: any }> {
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
  return { lotado: Boolean(resultado.lotado), config: resultado.config };
}

/**
 * Núcleo de "confirmar uma reserva" — checagem de capacidade, gravação em chatbot_reservations,
 * ajuste do total acumulado e os dois avisos (nova reserva / lotação atingida). Compartilhado
 * entre o fluxo do Instagram (`finalizarReserva`, acima) e a reserva externa por link
 * (`src/app/api/r/[slug]/reservar/route.ts`) — de propósito: são as MESMAS regras de
 * horário/capacidade valendo nos dois canais, lidas ao vivo de `chatbot_account_settings` a cada
 * chamada, então uma mudança feita no painel (Instagram) vale automaticamente pro link também, sem
 * nenhuma sincronização manual. Não manda mensagem nenhuma (isso é responsabilidade de quem chama,
 * já que os dois canais avisam o cliente de formas bem diferentes) e não escreve na planilha (ver
 * `sincronizarComPlanilha` — separado de propósito, pra quem chama poder avisar o cliente antes).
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
  }
): Promise<{ ok: boolean; mensagem: string; reservaId?: string; config: any; lotado?: boolean }> {
  const { data: config } = await buscarConfig(admin, accountId);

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
    p_limite: modoHorarioLivre || dados.periodo ? limiteMaximo ?? null : null,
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
    return {
      ok: false,
      config,
      mensagem:
        "Deu um probleminha aqui pra registrar sua reserva — pode tentar de novo em alguns minutos? Se persistir, chama a gente direto.",
    };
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
      "reserva_habilitada, reserva_pausa_ativa, reserva_pausa_mensagem, reserva_regras_texto, reserva_mensagem_limite_maximo, reserva_limite_maximo, reserva_limite_maximo_jantar, reserva_cutoff_horario, google_sheet_id, reserva_msg_inicial, reserva_msg_pergunta_data, reserva_msg_pergunta_periodo, reserva_msg_pergunta_pessoas, reserva_msg_pergunta_whatsapp, reserva_msg_confirmada, reserva_msg_recusada, reserva_datas_bloqueadas, reserva_modo, reserva_horarios, reserva_periodo_almoco_habilitado, reserva_periodo_jantar_habilitado, reserva_dias_fechados, reserva_recuperacao_habilitada, reserva_lista_espera_habilitada"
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

async function atualizarEtapa(admin: Admin, conversaId: string, etapa: string, dados: any) {
  await admin
    .from("chatbot_conversations")
    .update({ etapa_atual: etapa, dados_coletados: dados, atualizado_em: new Date().toISOString() })
    .eq("id", conversaId);
}

async function encerrarConversa(admin: Admin, conversaId: string) {
  await admin.from("chatbot_conversations").delete().eq("id", conversaId);
}

// --- Interpretação de respostas (aceita clique no botão OU texto digitado, sempre) ---

function interpretarData(
  payload: string | undefined,
  texto: string | undefined,
  hojeFechado: boolean
): "hoje" | "amanha" | "outro" | "invalido" {
  if (payload === RESERVA_DATA_HOJE) return hojeFechado ? "invalido" : "hoje";
  if (payload === RESERVA_DATA_AMANHA) return "amanha";
  if (payload === RESERVA_DATA_OUTRO) return "outro";

  const t = texto ? normalizar(texto) : "";
  if (!t) return "invalido";
  if (!hojeFechado && t.includes("hoje")) return "hoje";
  if (t.includes("amanha")) return "amanha";
  if (t.includes("outro")) return "outro";
  return "invalido";
}

function interpretarPeriodo(payload: string | undefined, texto: string | undefined): "almoco" | "jantar" | null {
  if (payload === RESERVA_PERIODO_ALMOCO) return "almoco";
  if (payload === RESERVA_PERIODO_JANTAR) return "jantar";

  const t = texto ? normalizar(texto) : "";
  if (t.includes("almoc")) return "almoco";
  if (t.includes("jant")) return "jantar";
  return null;
}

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

function interpretarQuantidade(texto: string | undefined): number | null {
  if (!texto) return null;
  const match = texto.match(/\d+/);
  if (!match) return null;
  const numero = parseInt(match[0], 10);
  return Number.isFinite(numero) && numero > 0 ? numero : null;
}

/** Reconhece um pedido de desistência do fluxo de reserva, digitado livremente em qualquer etapa. */
function ehPedidoDeCancelamento(texto: string | undefined): boolean {
  const t = texto ? normalizar(texto.trim()) : "";
  if (!t) return false;
  return /^(cancelar|cancela|desistir|desisto|parar|encerrar|sair)\b/.test(t);
}

function interpretarSimNao(payload: string | undefined, texto: string | undefined): boolean | null {
  if (payload === RESERVA_CONFIRMAR_SIM) return true;
  if (payload === RESERVA_CONFIRMAR_NAO) return false;

  const t = texto ? normalizar(texto) : "";
  if (!t) return null;
  if (/^(sim|s|confirmo|confirmar|pode|isso|ok)\b/.test(t)) return true;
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

function parseDataLivre(texto: string, hojeSP: DataSimples): DataSimples | null {
  const match = texto.match(/(\d{1,2})[\/\-.](\d{1,2})(?:[\/\-.](\d{2,4}))?/);
  if (!match) return null;

  const dia = parseInt(match[1], 10);
  const mes = parseInt(match[2], 10);
  if (dia < 1 || dia > 31 || mes < 1 || mes > 12) return null;

  let ano = hojeSP.ano;
  if (match[3]) {
    ano = parseInt(match[3], 10);
    if (match[3].length === 2) ano += 2000;
  } else {
    const candidata = new Date(Date.UTC(ano, mes - 1, dia));
    const hoje = new Date(Date.UTC(hojeSP.ano, hojeSP.mes - 1, hojeSP.dia));
    if (candidata < hoje) ano += 1;
  }

  return { ano, mes, dia };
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
