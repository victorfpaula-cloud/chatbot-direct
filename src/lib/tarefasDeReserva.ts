import { criarClienteAdmin } from "@/lib/supabase/admin";
import { enviarMensagemDirect } from "@/lib/metaMessaging";
import {
  agoraEmSaoPaulo,
  buscarConfig,
  cabeNoLimite,
  dataAindaAceitaReserva,
  formatarDataBR,
  lembrarReservaParada,
  limiteMaximoDoPeriodo,
  paraDataSimplesDeISO,
  paraISO,
  pedirConfirmacao,
  resumoDaReserva,
  somaPessoasReservadas,
} from "@/lib/reservas";
import { notificarVagaNaListaDeEspera } from "@/lib/webPush";

// Tarefas periódicas das reservas pelo Direct (ver /api/cron/direct): lembrar quem parou no meio e
// avisar a lista de espera. Só das 9h às 22h, e sempre dentro das 24h que a Meta permite.

type Admin = ReturnType<typeof criarClienteAdmin>;
const MINUTO = 60_000;
const HORA = 60 * MINUTO;
/** Tempo que um aviso de vaga "segura" o lugar antes de o próximo da fila ser chamado. */
const VALIDADE_DO_AVISO_MS = HORA;

const atras = (ms: number) => new Date(Date.now() - ms).toISOString();

export function horarioDeFalarComCliente(hora = agoraEmSaoPaulo().hora): boolean {
  return hora >= 9 && hora < 22;
}

async function buscarContaAtiva(admin: Admin, accountId: string) {
  const { data } = await admin
    .from("chatbot_accounts")
    .select("id, access_token, shoppinghub")
    .eq("id", accountId)
    .eq("active", true)
    .maybeSingle();
  return data && !data.shoppinghub ? data : null;
}

async function equipeAssumiu(admin: Admin, accountId: string, clienteId: string): Promise<boolean> {
  const { data, error } = await admin
    .from("chatbot_direct_pausas")
    .select("pausado_em")
    .eq("account_id", accountId)
    .eq("cliente_instagram_scoped_id", clienteId)
    .gte("pausado_em", atras(24 * HORA))
    .maybeSingle();
  return Boolean(error || data);
}

/** Um lembrete só, 25 a 55 minutos depois de a pessoa parar (a reserva pela metade vale 1 hora). */
export async function lembrarReservasParadas(admin: Admin): Promise<number> {
  const { data: conversas, error } = await admin
    .from("chatbot_conversations")
    .select("id, account_id, instagram_scoped_id, etapa_atual, dados_coletados, atualizado_em")
    .eq("fluxo_atual", "reserva")
    .not("etapa_atual", "like", "lista_espera%")
    .is("humano_respondeu_em", null)
    .gte("atualizado_em", atras(55 * MINUTO))
    .lte("atualizado_em", atras(25 * MINUTO))
    .order("atualizado_em", { ascending: true })
    .limit(20);
  if (error) throw error;

  const resultados = await Promise.all(
    (conversas ?? []).map(async (c) => {
      try {
        if (c.dados_coletados?.da_lista_espera) return false;
        const cliente = (q: any) => q.eq("account_id", c.account_id).eq("instagram_scoped_id", c.instagram_scoped_id);
        const [conta, assumiu, lembrete, reserva] = await Promise.all([
          buscarContaAtiva(admin, c.account_id),
          equipeAssumiu(admin, c.account_id, c.instagram_scoped_id),
          cliente(admin.from("chatbot_lembretes_reserva").select("id")).gte("enviado_em", atras(24 * HORA)).limit(1).maybeSingle(),
          cliente(admin.from("chatbot_reservations").select("id")).gte("confirmado_em", atras(24 * HORA)).limit(1).maybeSingle(),
        ]);
        if (!conta || assumiu || lembrete.error || lembrete.data || reserva.error || reserva.data) return false;

        return await lembrarReservaParada(admin, conta, c.instagram_scoped_id, c, async () => {
          // Só passa se nada mudou desde a leitura: se a pessoa acabou de responder, não manda.
          const { data: minha } = await admin
            .from("chatbot_conversations")
            .update({ atualizado_em: new Date().toISOString() })
            .eq("id", c.id)
            .eq("atualizado_em", c.atualizado_em)
            .select("id");
          if (!minha?.length) return false;
          const { error: erroAoMarcar } = await admin
            .from("chatbot_lembretes_reserva")
            .insert({ account_id: c.account_id, instagram_scoped_id: c.instagram_scoped_id, etapa: c.etapa_atual });
          return !erroAoMarcar;
        });
      } catch (erro) {
        console.error("Falha ao lembrar reserva parada:", erro);
        return false;
      }
    })
  );
  return resultados.filter(Boolean).length;
}

/** Abriu lugar (cancelamento, limite maior): chama a fila por ordem de chegada. */
export async function avisarListaDeEspera(admin: Admin): Promise<{ avisados: number; paraEquipe: number }> {
  const hoje = paraISO(agoraEmSaoPaulo());
  await admin.from("chatbot_lista_espera").update({ status: "expirada" }).eq("status", "aguardando").lt("data_reserva", hoje);

  const { data: fila, error } = await admin
    .from("chatbot_lista_espera")
    .select("*")
    .eq("status", "aguardando")
    .order("criado_em", { ascending: true })
    .limit(100);
  if (error) throw error;

  const configs = new Map<string, any>();
  const ocupados = new Map<string, number>();
  let avisados = 0;
  let paraEquipe = 0;

  for (const item of fila ?? []) {
    try {
      if (!configs.has(item.account_id)) configs.set(item.account_id, (await buscarConfig(admin, item.account_id)).data);
      const config = configs.get(item.account_id);
      if (!config?.reserva_habilitada || config.reserva_pausa_ativa || config.reserva_lista_espera_habilitada === false) continue;
      if (!dataAindaAceitaReserva(config, item.data_reserva, item.periodo)) continue;

      const periodo = config.reserva_modo === "horario" ? null : item.periodo;
      const chave = `${item.account_id}|${item.data_reserva}|${periodo ?? "*"}`;
      if (!ocupados.has(chave)) {
        let chamados = admin
          .from("chatbot_lista_espera")
          .select("quantidade_pessoas")
          .eq("account_id", item.account_id)
          .eq("data_reserva", item.data_reserva)
          .eq("status", "avisado")
          .gte("avisado_em", atras(VALIDADE_DO_AVISO_MS));
        if (periodo) chamados = chamados.eq("periodo", periodo);
        const [reservadas, { data: segurando, error: erroChamados }] = await Promise.all([
          somaPessoasReservadas(admin, item.account_id, item.data_reserva, periodo),
          chamados,
        ]);
        if (erroChamados) throw erroChamados;
        ocupados.set(chave, reservadas + (segurando ?? []).reduce((n, l) => n + l.quantidade_pessoas, 0));
      }
      const limite = limiteMaximoDoPeriodo(config, periodo ?? undefined);
      if (typeof limite === "number" && !cabeNoLimite(ocupados.get(chave)!, item.quantidade_pessoas, limite)) continue;

      const conta = await buscarContaAtiva(admin, item.account_id);
      if (!conta) continue;
      const doCliente = (q: any) => q.eq("account_id", item.account_id).eq("instagram_scoped_id", item.instagram_scoped_id);
      const [assumiu, ultima, conversa] = await Promise.all([
        equipeAssumiu(admin, item.account_id, item.instagram_scoped_id),
        doCliente(admin.from("chatbot_atendimentos").select("id")).gte("mensagem_recebida_em", atras(23 * HORA)).limit(1).maybeSingle(),
        doCliente(admin.from("chatbot_conversations").select("id")).gte("atualizado_em", atras(HORA)).limit(1).maybeSingle(),
      ]);
      // No meio de outra conversa com o bot: deixa pra próxima rodada, sem atrapalhar.
      if (conversa.error || conversa.data) continue;

      const { data: minha } = await admin
        .from("chatbot_lista_espera")
        .update({ status: "avisado", avisado_em: new Date().toISOString() })
        .eq("id", item.id)
        .eq("status", "aguardando")
        .select("id");
      if (!minha?.length) continue;
      ocupados.set(chave, ocupados.get(chave)! + item.quantidade_pessoas);

      const dados = {
        nome: item.cliente_nome,
        username: item.cliente_username,
        whatsapp: item.whatsapp,
        data_reserva: item.data_reserva,
        data_reserva_br: formatarDataBR(paraDataSimplesDeISO(item.data_reserva)),
        periodo: item.periodo,
        quantidade_pessoas: item.quantidade_pessoas,
        da_lista_espera: true,
      };

      let chamou = false;
      if (!assumiu && ultima.data) {
        try {
          await doCliente(admin.from("chatbot_conversations").delete());
          const { error: erroConversa } = await admin.from("chatbot_conversations").insert({
            account_id: item.account_id,
            instagram_scoped_id: item.instagram_scoped_id,
            fluxo_atual: "reserva",
            etapa_atual: "confirmacao",
            dados_coletados: dados,
            atualizado_em: new Date().toISOString(),
          });
          if (erroConversa) throw erroConversa;
          await enviarMensagemDirect(
            conta.access_token,
            item.instagram_scoped_id,
            "Boa notícia: abriu uma vaga! 🎉 Ela fica com quem confirmar primeiro, então me responde em até 1 hora."
          );
          await pedirConfirmacao(conta, item.instagram_scoped_id, dados);
          chamou = true;
        } catch (erro) {
          console.error("Falha ao avisar a lista de espera pelo Direct:", erro);
          await doCliente(admin.from("chatbot_conversations").delete());
        }
      }
      if (chamou) {
        avisados++;
      } else {
        paraEquipe++;
        await admin.from("chatbot_lista_espera").update({ status: "equipe" }).eq("id", item.id);
        await notificarVagaNaListaDeEspera(admin, item.account_id, item.cliente_nome, resumoDaReserva(dados));
      }
    } catch (erro) {
      console.error("Falha ao processar a lista de espera:", erro);
    }
  }
  return { avisados, paraEquipe };
}
