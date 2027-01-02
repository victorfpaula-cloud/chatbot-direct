import { criarClienteAdmin } from "@/lib/supabase/admin";
import { montarRelatorio } from "@/lib/relatorioSemanal";
import { contaComoFranquia, lerPeriodo, montarPainel, resumirPainel } from "@/lib/franquia";
import { Bloco, PainelDaFranquia } from "@/app/franquia/pecas/PainelDaFranquia";
import { hojeEmSaoPauloISO, ultimosDiasEmSaoPauloISO } from "@/lib/datas";
import { BotaoCopiar } from "@/app/contas/BotaoCopiar";
import {
  CLASSE_RÓTULO,
  CLASSE_AJUDA,
  CLASSE_CHECKBOX,
  CLASSE_BOTAO_SALVAR,
  CLASSE_AVISO_SALVO,
  CLASSE_AVISO_ERRO,
} from "../estilosDeCampo";
import EmailsDeRelatorioEditor from "./EmailsDeRelatorioEditor";

export const dynamic = "force-dynamic";

// O resumo por dia (chatbot_resumo_diario) começou aqui: só esse primeiro mês é incompleto.
const PRIMEIRO_DIA_DO_RESUMO = "2026-11-24";

function formatarHora(iso: string): string {
  return new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" }).format(
    new Date(iso)
  );
}

function formatarDataHora(iso: string): string {
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

function formatarDataCurta(iso: string): string {
  const [ano, mes, dia] = iso.split("-").map((v) => parseInt(v, 10));
  return new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC", day: "2-digit", month: "2-digit" }).format(
    new Date(Date.UTC(ano, mes - 1, dia, 12))
  );
}

/** "2026-12-01" → "Dezembro/2026" */
function formatarMes(iso: string): string {
  const [ano, mes] = iso.split("-").map((v) => parseInt(v, 10));
  const nome = new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC", month: "long" }).format(new Date(Date.UTC(ano, mes - 1, 1, 12)));
  return `${nome.charAt(0).toUpperCase()}${nome.slice(1)}/${ano}`;
}

/** Mês que ainda não fechou, ou o primeiro, que começou no meio. */
function observacaoDoMes(iso: string): string | null {
  const mes = iso.slice(0, 7);
  if (mes === hojeEmSaoPauloISO().slice(0, 7)) return "até ontem";
  return mes === PRIMEIRO_DIA_DO_RESUMO.slice(0, 7) ? `a partir de ${formatarDataCurta(PRIMEIRO_DIA_DO_RESUMO)}` : null;
}

function NumeroDoMes({ valor, rotulo, detalhe }: { valor: number; rotulo: string; detalhe?: string }) {
  return (
    <div>
      <p className="text-lg font-bold leading-tight text-neutral-50">{valor}</p>
      <p className="text-xs text-neutral-500">{rotulo}</p>
      {detalhe && <p className="text-xs text-neutral-500">{detalhe}</p>}
    </div>
  );
}

export default async function RelatoriosPage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams: { erro?: string; salvo?: string; enviado?: string; periodo?: string };
}) {
  const admin = criarClienteAdmin();
  const periodo = lerPeriodo(searchParams.periodo);
  // A lista de conversas só existe por 30 dias; os períodos maiores do painel vêm dos números guardados.
  const dias = periodo === "hoje" ? 1 : periodo === "7" ? 7 : 30;

  const [{ data: daConta }, { data: config }, { data: meses, error: erroNosMeses }, conta, relatorio] = await Promise.all([
    admin.from("chatbot_accounts").select("shoppinghub").eq("id", params.id).maybeSingle(),
    admin
      .from("chatbot_account_settings")
      .select("relatorio_email, relatorio_habilitado, relatorio_ultimo_envio_em")
      .eq("account_id", params.id)
      .maybeSingle(),
    admin
      .from("chatbot_resumo_mensal")
      .select("mes, pessoas, mensagens, reservas, reservas_pessoas")
      .eq("account_id", params.id)
      .order("mes", { ascending: false }),
    contaComoFranquia(admin, params.id)
      .then(async (c) => c && { franquia: c, painel: await montarPainel(admin, c, periodo) })
      .catch((erro) => {
        console.error("Falha ao montar o painel da conta:", erro);
        return null;
      }),
    montarRelatorio(admin, params.id, ultimosDiasEmSaoPauloISO(dias)),
  ]);
  // Extra da tela: se falhar, some só essa parte.
  if (erroNosMeses) console.error("Falha ao buscar o resumo mês a mês:", erroNosMeses);

  if (daConta?.shoppinghub) {
    return <p className="text-sm text-neutral-400">Esta conta é respondida pelo aplicativo do shopping. As conversas e os números dela ficam lá.</p>;
  }

  const maisCheio = relatorio.diaComMaisMensagens;
  const resumo = conta && conta.painel.total.mensagens > 0 ? resumirPainel(conta.painel) : null;

  return (
    <div className="flex flex-col gap-4 lg:gap-5">
      {searchParams.salvo && <div className={CLASSE_AVISO_SALVO}>Configuração salva.</div>}
      {searchParams.enviado && <div className={CLASSE_AVISO_SALVO}>Relatório enviado.</div>}
      {searchParams.erro && <div className={CLASSE_AVISO_ERRO}>{searchParams.erro}</div>}

      {conta ? (
        <PainelDaFranquia franquia={conta.franquia} painel={conta.painel} base={`/contas/${params.id}/relatorios`} pdf={`/api/contas/relatorio-pdf?conta=${params.id}`} admin cabecalho={false} />
      ) : (
        <div className={CLASSE_AVISO_ERRO}>Não deu para carregar os números agora. Atualize a página em um minuto.</div>
      )}

      <div className="grid gap-4 lg:grid-cols-12 lg:gap-5">
      {resumo && (
        <Bloco titulo="Resumo" className={meses?.length ? "lg:col-span-5" : "lg:col-span-12"}>
          <p className="max-w-prose text-pretty text-[17px] leading-relaxed text-neutral-100">{resumo}</p>
          <div className="mt-5 self-start"><BotaoCopiar texto={resumo} rotulo="Copiar resumo" /></div>
        </Bloco>
      )}

      {meses && meses.length > 0 && (
        <Bloco className={resumo ? "lg:col-span-7" : "lg:col-span-12"} titulo="Mês a mês" apoio="Esses números ficam guardados, mesmo depois que as conversas saem do histórico.">
          <div className="divide-y divide-white/5 rounded-xl border border-white/10 bg-white/[0.02]">
            {meses.map((m) => {
              const observacao = observacaoDoMes(m.mes);
              return (
                <div key={m.mes} className="px-4 py-3 sm:flex sm:items-center sm:justify-between sm:gap-4">
                  <p className="text-sm font-semibold text-neutral-200">
                    {formatarMes(m.mes)}
                    {observacao && <span className="ml-2 text-xs font-normal text-neutral-500 lg:ml-0 lg:block">{observacao}</span>}
                  </p>
                  <div className="mt-2 grid grid-cols-3 gap-3 sm:mt-0 sm:w-72 sm:shrink-0">
                    <NumeroDoMes valor={m.pessoas} rotulo={m.pessoas === 1 ? "pessoa" : "pessoas"} />
                    <NumeroDoMes valor={m.mensagens} rotulo={m.mensagens === 1 ? "mensagem" : "mensagens"} />
                    {relatorio.reservaHabilitada && (
                      <NumeroDoMes
                        valor={m.reservas}
                        rotulo={m.reservas === 1 ? "reserva" : "reservas"}
                        detalhe={`${m.reservas_pessoas} ${m.reservas_pessoas === 1 ? "pessoa" : "pessoas"}`}
                      />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </Bloco>
      )}
      </div>

      <Bloco
        titulo="Quem chamou"
        apoio={[
          dias === 1 ? "Hoje." : `Últimos ${dias} dias, de ${formatarDataCurta(relatorio.inicioISO)} a ${formatarDataCurta(relatorio.fimISO)}.`,
          dias > 1 && maisCheio ? `Média de ${relatorio.mediaMensagensPorDia.toLocaleString("pt-BR")} mensagens por dia; o dia mais movimentado foi ${formatarDataCurta(maisCheio.dataISO)}, com ${maisCheio.total}.` : "",
          relatorio.totalComErro > 0 ? `${relatorio.totalComErro} com erro.` : "",
          "Os horários são da primeira mensagem de cada pessoa e da nossa resposta.",
        ].filter(Boolean).join(" ")}
      >
        {relatorio.atendimentos.length === 0 ? (
          <p className={CLASSE_AJUDA}>Nenhum atendimento nesse período.</p>
        ) : (
          <div className="max-h-96 overflow-y-auto rounded-xl border border-white/10">
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 bg-neutral-950/95 text-[11px] uppercase tracking-wide text-neutral-500">
                <tr>
                  <th className="px-3 py-2 font-semibold">Cliente</th>
                  <th className="hidden px-3 py-2 font-semibold sm:table-cell">Dia</th>
                  <th className="px-3 py-2 font-semibold">Chegou</th>
                  <th className="hidden px-3 py-2 font-semibold sm:table-cell">Resposta</th>
                  <th className="px-3 py-2 text-right font-semibold"><span className="sm:hidden">Msgs</span><span className="hidden sm:inline">Mensagens</span></th>
                </tr>
              </thead>
              <tbody>
                {relatorio.atendimentos.map((a, i) => (
                  <tr key={i} className="border-t border-white/5">
                    <td className="break-words px-3 py-2 text-neutral-200">
                      {a.clienteNome ?? "Cliente"}
                      {a.clienteUsername ? <span className="block break-all text-[13px] text-neutral-500 sm:inline sm:text-sm"> @{a.clienteUsername}</span> : null}
                      {a.teveErro && (
                        <span className="ml-2 rounded-full border border-red-900 bg-red-950 px-1.5 py-0.5 text-[10px] text-red-300">
                          erro
                        </span>
                      )}
                    </td>
                    <td className="hidden whitespace-nowrap px-3 py-2 text-neutral-400 sm:table-cell">{formatarDataCurta(a.diaISO)}</td>
                    <td className="whitespace-nowrap px-3 py-2 text-neutral-400">
                      <span className="sm:hidden">{formatarDataCurta(a.diaISO)} </span>
                      {a.horarioMensagem ? formatarHora(a.horarioMensagem) : "—"}
                    </td>
                    <td className="hidden whitespace-nowrap px-3 py-2 text-neutral-400 sm:table-cell">{formatarHora(a.horarioResposta)}</td>
                    <td className="px-3 py-2 text-right text-neutral-300">{a.totalMensagens}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Bloco>

      {relatorio.storiesConectado && relatorio.storiesPorDia && relatorio.storiesPorDia.length > 0 && (
        <Bloco
          titulo="Stories publicados por dia"
          apoio={`${relatorio.totalStoriesPublicados} publicados${(relatorio.totalStoriesComErro ?? 0) > 0 ? `, ${relatorio.totalStoriesComErro} com erro` : ""}.`}
        >
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {relatorio.storiesPorDia.map((s) => (
                <div
                  key={s.dataISO}
                  className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-white/[0.02] px-3 py-2 text-sm"
                >
                  <span className="text-neutral-300">{formatarDataCurta(s.dataISO)}</span>
                  <span className="font-semibold text-neutral-100">{s.total}</span>
                </div>
              ))}
            </div>
        </Bloco>
      )}

      <Bloco titulo="Relatório por e-mail" apoio="Os números principais no e-mail e este painel inteiro em PDF, no anexo.">
        <form action="/api/contas/relatorio-config" method="POST" className="flex flex-col gap-4">
          <input type="hidden" name="account_id" value={params.id} />

          <div>
            <label className={CLASSE_RÓTULO}>E-mails de destino</label>
            <EmailsDeRelatorioEditor valorInicial={config?.relatorio_email ?? ""} />
          </div>

          <label className="flex items-center gap-2.5 text-sm text-neutral-300">
            <input
              type="checkbox"
              name="relatorio_habilitado"
              value="1"
              defaultChecked={config?.relatorio_habilitado ?? false}
              className={CLASSE_CHECKBOX}
            />
            Enviar automaticamente toda segunda-feira de manhã (últimos 7 dias)
          </label>

          {config?.relatorio_ultimo_envio_em && (
            <p className={CLASSE_AJUDA}>Último envio: {formatarDataHora(config.relatorio_ultimo_envio_em)}</p>
          )}

          <div className="flex items-center gap-3">
            <button type="submit" className={CLASSE_BOTAO_SALVAR}>
              Salvar
            </button>
          </div>
        </form>

        <form action="/api/contas/relatorio-enviar" method="POST" className="mt-4">
          <input type="hidden" name="account_id" value={params.id} />
          <div className="flex flex-wrap gap-2">
            {[7, 30].map((d) => (
              <button
                key={d}
                type="submit"
                name="dias"
                value={d}
                className="rounded-xl border border-white/10 bg-white/[0.04] px-5 py-2.5 text-sm font-semibold text-neutral-200 transition hover:border-white/25 hover:bg-white/10"
              >
                Enviar agora: {d} dias
              </button>
            ))}
          </div>
        </form>
      </Bloco>
    </div>
  );
}
