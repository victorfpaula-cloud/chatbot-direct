import Link from "next/link";
import SeletorDeDia from "./SeletorDeDia";
import { criarClienteAdmin } from "@/lib/supabase/admin";
import { hojeEmSaoPauloISO, somarDiasISO } from "@/lib/datas";
import { CLASSE_SECAO } from "../[id]/estilosDeCampo";
import {
  type Reserva,
  type LimitesPorPeriodo,
  CartaoDePeriodo,
} from "@/app/reservas/reservasCompartilhado";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

// Visão "admin master" pedida pelo Victor (29/10/2026, ver histórico) — mora dentro de /contas,
// que o middleware já protege com a sessão dele (Supabase Auth), sem precisar logar como
// funcionário de uma conta específica só pra ver a reserva de outra.
//
// 28/11/2026: virou a mesma experiência operacional de /reservas (confirmar presença, editar,
// excluir) — pedido do Victor pra administrar as reservas de todas as contas numa tela só, "que
// nem a tela dos funcionários". Reaproveita direto CartaoDePeriodo/CartaoDeReserva
// (reservasCompartilhado.tsx) — mesmo cartão de vidro, mesmos botões — só agrupado por conta
// abaixo do nome de cada restaurante em vez de um adesivinho por cartão.

function formatarDataParaRotulo(dataISO: string, hojeISO: string): string {
  if (dataISO === hojeISO) return "Hoje";
  if (dataISO === somarDiasISO(hojeISO, 1)) return "Amanhã";
  if (dataISO === somarDiasISO(hojeISO, -1)) return "Ontem";
  const [ano, mes, dia] = dataISO.split("-");
  return `${dia}/${mes}/${ano}`;
}

// Mesma ordem de período que CartaoDePeriodo já usa internamente (almoco/jantar com cor própria,
// qualquer outra coisa — modo "horário livre" — cai no estilo genérico) — só decide a ORDEM das
// seções aqui; "0" < "1<horário>" < "2" garante almoço primeiro, horário livre pelo próprio
// horário, jantar por último.
function chaveDeOrdenacao(periodo: string): string {
  if (periodo === "almoco") return "0";
  if (periodo === "jantar") return "2";
  return /^\d{2}:\d{2}$/.test(periodo) ? `1${periodo}` : "9";
}

export default async function ReservasMasterPage({
  searchParams,
}: {
  searchParams: { data?: string };
}) {
  const hojeISO = hojeEmSaoPauloISO();
  const dataSelecionada = searchParams.data && /^\d{4}-\d{2}-\d{2}$/.test(searchParams.data) ? searchParams.data : hojeISO;

  const admin = criarClienteAdmin();

  const [{ data: contas }, { data: settingsComReserva }] = await Promise.all([
    admin.from("chatbot_accounts").select("id, page_name").eq("active", true),
    admin
      .from("chatbot_account_settings")
      .select("account_id, reserva_habilitada, reserva_limite_maximo, reserva_limite_maximo_jantar")
      .eq("reserva_habilitada", true),
  ]);

  const settingsPorConta = new Map((settingsComReserva ?? []).map((s) => [s.account_id, s]));
  const contasComReserva = (contas ?? [])
    .filter((c) => settingsPorConta.has(c.id))
    .sort((a, b) => a.page_name.localeCompare(b.page_name, "pt-BR"));

  const reservasPorConta = new Map<string, Reserva[]>();
  if (contasComReserva.length > 0) {
    const { data: reservas } = await admin
      .from("chatbot_reservations")
      .select(
        "id, account_id, instagram_scoped_id, cliente_nome, cliente_instagram_username, data_reserva, periodo, quantidade_pessoas, whatsapp, confirmado_em, foto_manual_url, presenca_confirmada"
      )
      .in("account_id", contasComReserva.map((c) => c.id))
      .eq("data_reserva", dataSelecionada);

    for (const r of reservas ?? []) {
      const lista = reservasPorConta.get(r.account_id) ?? [];
      lista.push(r);
      reservasPorConta.set(r.account_id, lista);
    }
  }

  const totalDeReservas = Array.from(reservasPorConta.values()).reduce((soma, lista) => soma + lista.length, 0);
  const totalDePessoas = Array.from(reservasPorConta.values())
    .flat()
    .reduce((soma, r) => soma + (r.quantidade_pessoas ?? 0), 0);

  const hrefAtualizar = `/contas/reservas?data=${dataSelecionada}`;

  const VIDRO =
    "border border-white/10 bg-white/[0.06] shadow-[inset_0_1px_0_rgba(255,255,255,0.07)] [backdrop-filter:blur(14px)] [-webkit-backdrop-filter:blur(14px)]";
  const BOTAO_VIDRO = `${VIDRO} flex items-center justify-center rounded-xl text-neutral-200 transition hover:bg-white/[0.1] active:scale-[0.98]`;
  const diaAnterior = somarDiasISO(dataSelecionada, -1);
  const diaSeguinte = somarDiasISO(dataSelecionada, 1);

  return (
    <main className="mx-auto max-w-4xl px-3 py-6 sm:px-6 sm:py-10 md:max-w-5xl md:px-10 lg:max-w-6xl lg:px-12">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Reservas</h1>
        <Link href="/contas" className={`${BOTAO_VIDRO} px-4 py-2 text-sm`}>
          Voltar
        </Link>
      </div>
      <p className="mt-1 text-xs text-neutral-500">
        Todas as contas. Confirmar, editar ou excluir aqui reflete direto na conta de cada restaurante.
      </p>

      <div className={`${VIDRO} mt-5 grid grid-cols-[44px_1fr_44px] items-stretch rounded-2xl`}>
        <Link href={`/contas/reservas?data=${diaAnterior}`} aria-label="Dia anterior" className="flex items-center justify-center rounded-l-2xl text-lg text-neutral-300 transition hover:bg-white/[0.08]">
          &lsaquo;
        </Link>
        <div className="border-x border-white/10 px-3 py-2 text-center">
          <label htmlFor="data-reservas" className="block text-sm font-semibold text-neutral-100">
            {formatarDataParaRotulo(dataSelecionada, hojeISO)}
          </label>
          <SeletorDeDia valor={dataSelecionada} />
        </div>
        <Link href={`/contas/reservas?data=${diaSeguinte}`} aria-label="Dia seguinte" className="flex items-center justify-center rounded-r-2xl text-lg text-neutral-300 transition hover:bg-white/[0.08]">
          &rsaquo;
        </Link>
      </div>
      <p className="mt-3 text-sm text-neutral-400">
        <span className="font-semibold text-neutral-200">{totalDeReservas}</span> reserva(s) ·{" "}
        <span className="font-semibold text-neutral-200">{totalDePessoas}</span> pessoa(s) em {contasComReserva.length} conta(s)
      </p>

      <div className="mt-4 flex flex-col gap-3">
        {contasComReserva.length === 0 && (
          <div className={CLASSE_SECAO}>
            <p className="text-sm text-neutral-400">Nenhuma conta com Reserva ativada ainda.</p>
          </div>
        )}

        {contasComReserva.map((conta) => {
          const reservas = reservasPorConta.get(conta.id) ?? [];
          const settings = settingsPorConta.get(conta.id);
          const limites: LimitesPorPeriodo = {
            almoco: settings?.reserva_limite_maximo ?? null,
            jantar: settings?.reserva_limite_maximo_jantar ?? settings?.reserva_limite_maximo ?? null,
          };

          const porPeriodo = new Map<string, Reserva[]>();
          for (const r of reservas) {
            const chave = r.periodo ?? "sem_periodo";
            const lista = porPeriodo.get(chave) ?? [];
            lista.push(r);
            porPeriodo.set(chave, lista);
          }
          const periodosOrdenados = Array.from(porPeriodo.keys()).sort(
            (a, b) => chaveDeOrdenacao(a).localeCompare(chaveDeOrdenacao(b))
          );

          const totalPessoasConta = reservas.reduce((soma, r) => soma + (r.quantidade_pessoas ?? 0), 0);

          return (
            <details
              key={conta.id}
              open={reservas.length > 0}
              className={`group ${VIDRO} rounded-2xl`}
            >
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3.5 [&::-webkit-details-marker]:hidden">
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold text-neutral-100">{conta.page_name}</span>
                  <span className="block text-xs text-neutral-400">
                    {reservas.length === 0
                      ? "Sem reservas neste dia"
                      : `${reservas.length} reserva(s) · ${totalPessoasConta} pessoa(s)`}
                  </span>
                </span>
                <span aria-hidden="true" className="text-neutral-400 transition-transform group-open:rotate-180">▾</span>
              </summary>
              <div className="border-t border-white/10 px-3 pb-3 pt-2">
                <div className="mb-1 flex justify-end">
                  <Link href={`/contas/${conta.id}/reserva`} className="text-xs text-indigo-300 underline-offset-2 hover:underline">
                    Configurar
                  </Link>
                </div>
                {reservas.length === 0 ? (
                  <p className="py-2 text-sm text-neutral-500">Nenhuma reserva pra esse dia.</p>
                ) : (
                  <div className="divide-y divide-neutral-800">
                    {periodosOrdenados.map((periodo) => (
                      <CartaoDePeriodo
                        key={periodo}
                        periodo={periodo}
                        reservas={porPeriodo.get(periodo)!}
                        limites={limites}
                        hrefAtualizar={hrefAtualizar}
                      />
                    ))}
                  </div>
                )}
              </div>
            </details>
          );
        })}
      </div>
    </main>
  );
}
