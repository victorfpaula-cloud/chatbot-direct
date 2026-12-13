import { criarClienteAdmin } from "@/lib/supabase/admin";
import { agoraEmSaoPaulo, passouDoCutoff } from "@/lib/reservas";
import { hojeEmSaoPauloISO } from "@/lib/datas";
import { enviarWhatsAppTemplate, kapsoAtivo } from "@/lib/kapsoApi";

// Lembrete de comparecimento: mensagem automática por WhatsApp, uma vez por dia, pra quem confirmou
// reserva de JANTAR pra HOJE (ver enviarLembretesDaConta abaixo pro motivo de excluir almoço) —
// chamado pela rota de cron (ver src/app/api/cron/lembrete-reservas/route.ts), disparada 1x por dia
// por um cronjob externo gratuito no cron-job.org (agendado pro horário configurado da conta —
// 18:30 pro Único, único uso até 25/09/2026; ver conversa "Fluid Active CPU" na Vercel: rodava a
// cada 10min antes, trocado pra 1x/dia de propósito pra economizar execução — funciona bem enquanto
// só existir uma conta com um único horário configurado; se aparecer uma segunda conta com horário
// diferente, precisa voltar a rodar com mais frequência, ou passar a apontar pra 2+ horários
// fixos). Nunca disparado pelo fluxo de conversa em si. Cada conta liga/configura isso
// separadamente em /contas/[id]/reserva (reserva_lembrete_* em chatbot_account_settings).
//
// Até 22/09/2026 isso mandava por Instagram Direct e pulava quem reservou pelo link público
// (instagram_scoped_id "externo:...", sem conversa nenhuma por trás) ou à mão ("manual:..."). Foi
// pro WhatsApp exatamente pra cobrir esses dois casos também — todo mundo que reserva, por
// Instagram ou pelo link, já deixa o WhatsApp na mesma etapa da conversa (ver
// finalizarReserva/continuarFluxo em reservas.ts), então esse campo sozinho já basta, sem precisar
// mais olhar pra instagram_scoped_id aqui.
//
// Mensagem por template aprovado (Meta exige isso pra qualquer mensagem que o sistema inicia, fora
// da janela de 24h de uma conversa) — por isso não dá mais pra cada conta escrever um texto livre
// customizado (reserva_lembrete_mensagem foi removido da tela de configuração): o texto do template
// é fixo e igual pra todo mundo. O template aprovado pelo Victor na Meta ("lembrete_reserva") NÃO
// tem nenhuma variável ({{1}}, {{2}}...) no corpo — é texto 100% fixo, sem nome do cliente nem do
// restaurante. Chegou a ser chamado com 2 parâmetros (nome + restaurante) achando que o template
// tinha placeholder pra eles; a Meta recusa a mensagem quando a quantidade de parâmetros não bate
// com o template aprovado de verdade, então nenhum lembrete saía (bug real, 24/09/2026 — a falha
// ficava só no log, silenciosa, porque enviarWhatsAppTemplate nunca lança erro pra quem chama).

type Admin = ReturnType<typeof criarClienteAdmin>;

export const HORARIO_LEMBRETE_PADRAO = "18:40";

const TEMPLATE_LEMBRETE = "lembrete_reserva";
const IDIOMA_TEMPLATE = "pt_BR";

type ResultadoDoLembrete = {
  contaId: string;
  enviadas: number;
  puladas: number;
  falhas: number;
};

/** Manda o lembrete pra quem tem reserva de JANTAR hoje nessa conta — uma mensagem por WhatsApp
 * único (quem fez duas reservas pro mesmo dia recebe só uma). Só jantar de propósito: pedido do
 * Victor (25/09/2026) — o cron agora roda 1x por dia, por volta do horário configurado (18:30 pro
 * Único), bem depois do horário de almoço já ter passado; mandar "lembrete" de um almoço que já
 * aconteceu não faz sentido nenhum pra quem reservou. Sem WhatsApp cadastrado na reserva, pula (não
 * acontece na prática — o campo é obrigatório em toda etapa de reserva — mas cobre reserva antiga
 * migrada de outro sistema, sem esse dado). */
async function enviarLembretesDaConta(
  admin: Admin,
  conta: { id: string }
): Promise<ResultadoDoLembrete> {
  const hoje = hojeEmSaoPauloISO();
  const resultado: ResultadoDoLembrete = { contaId: conta.id, enviadas: 0, puladas: 0, falhas: 0 };

  const { data: reservas } = await admin
    .from("chatbot_reservations")
    .select("whatsapp")
    .eq("account_id", conta.id)
    .eq("data_reserva", hoje)
    .eq("periodo", "jantar");

  if (!reservas || reservas.length === 0) return resultado;

  const vistos = new Set<string>();

  for (const reserva of reservas) {
    const numero = reserva.whatsapp?.trim();
    if (!numero) {
      resultado.puladas++;
      continue;
    }

    const chave = numero.replace(/\D/g, "");
    if (vistos.has(chave)) continue;
    vistos.add(chave);

    try {
      // Sem parâmetros — o template aprovado não tem nenhuma variável no corpo (ver comentário no
      // topo do arquivo). Passar uma lista vazia aqui é o que faz enviarWhatsAppTemplate omitir o
      // campo "components" da chamada à Meta por completo, batendo com o formato de um template
      // 100% fixo.
      const enviou = await enviarWhatsAppTemplate(numero, TEMPLATE_LEMBRETE, IDIOMA_TEMPLATE, []);
      if (enviou) {
        resultado.enviadas++;
      } else {
        resultado.falhas++;
      }
    } catch (erro) {
      console.error(`Falha ao mandar lembrete de reserva pro WhatsApp ${numero} (conta ${conta.id}):`, erro);
      resultado.falhas++;
    }
  }

  return resultado;
}

/** Roda em toda chamada do cron: acha as contas cujo horário configurado já passou HOJE e que
 * ainda não receberam o lembrete hoje, manda pra cada uma, e marca a data — assim não importa a
 * frequência exata do cron (a cada 10min, 15min...), o lembrete sai uma vez só, no primeiro run
 * em ou depois do horário configurado, nunca de novo no mesmo dia. */
export async function processarLembretesDeReserva(admin: Admin): Promise<ResultadoDoLembrete[]> {
  // Kapso desligado (ver kapsoAtivo): não há nada a enviar e, principalmente, NÃO marca o
  // lembrete do dia como enviado. Atenção ao reativar: se for depois do horário do lembrete, ele
  // sai no primeiro ciclo do cron, naquele mesmo dia (pode ser perto ou depois da hora da reserva).
  if (!kapsoAtivo()) return [];

  const agora = agoraEmSaoPaulo();
  const hoje = hojeEmSaoPauloISO();

  const { data: settings } = await admin
    .from("chatbot_account_settings")
    .select("account_id, reserva_lembrete_horario, reserva_lembrete_ultima_data_enviada")
    .eq("reserva_habilitada", true)
    .eq("reserva_lembrete_habilitado", true);

  const pendentes = (settings ?? []).filter((s) => {
    if (s.reserva_lembrete_ultima_data_enviada === hoje) return false;
    const horario = s.reserva_lembrete_horario?.slice(0, 5) || HORARIO_LEMBRETE_PADRAO;
    return passouDoCutoff(horario, agora.hora, agora.minuto);
  });

  if (pendentes.length === 0) return [];

  const { data: contas } = await admin
    .from("chatbot_accounts")
    .select("id")
    .in(
      "id",
      pendentes.map((s) => s.account_id)
    );
  const contaPorId = new Map((contas ?? []).map((c) => [c.id, c]));

  const resultados: ResultadoDoLembrete[] = [];
  for (const s of pendentes) {
    const conta = contaPorId.get(s.account_id);
    if (!conta) continue;

    resultados.push(await enviarLembretesDaConta(admin, conta));

    // Marca como enviado hoje mesmo se alguma mensagem individual falhou — senão o cron tentaria
    // de novo a cada execução pelo resto do dia, reenviando pra quem já recebeu só porque UM
    // cliente deu erro.
    await admin
      .from("chatbot_account_settings")
      .update({ reserva_lembrete_ultima_data_enviada: hoje })
      .eq("account_id", s.account_id);
  }

  return resultados;
}
