import Link from "next/link";
import { criarClienteAdmin } from "@/lib/supabase/admin";
import { hojeEmSaoPauloISO, somarDiasISO } from "@/lib/datas";
import { CLASSE_SECAO, CLASSE_TITULO_SECAO } from "../[id]/estilosDeCampo";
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

  return (
    <main className="mx-auto max-w-4xl px-6 py-10 md:max-w-5xl md:px-10 lg:max-w-6xl lg:px-12">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Reservas — todas as contas</h1>
          <p className="mt-1 text-sm text-neutral-400">
            Confirmar presença, editar ou excluir aqui mesmo reflete direto na conta de cada
            restaurante — mesmo painel que a equipe usa em /reservas.
          </p>
        </div>
        <Link
          href="/contas"
          className="shrink-0 rounded-xl border border-white/10 bg-white/[0.04] px-4 py-2 text-sm text-neutral-300 transition hover:bg-white/[0.08]"
        >
          Voltar
        </Link>
      </div>

      <form method="GET" className="mt-6 flex flex-wrap items-end gap-3">
        <div>
          <label className="text-xs font-medium text-neutral-400">Dia</label>
          <input
            type="date"
            name="data"
            defaultValue={dataSelecionada}
            className="mt-1.5 rounded-xl border border-white/10 bg-black/25 px-3.5 py-2.5 text-sm text-neutral-100 focus:border-indigo-500/50 focus:outline-none focus:ring-1 focus:ring-indigo-500/30"
          />
        </div>
        <button
          type="submit"
          className="rounded-xl border border-indigo-500/30 bg-indigo-500/10 px-4 py-2.5 text-sm font-semibold text-indigo-200 transition hover:border-indigo-400/50 hover:bg-indigo-500/20"
        >
          Ver esse dia
        </button>
        <div className="flex gap-2">
          <Link
            href={`/contas/reservas?data=${somarDiasISO(dataSelecionada, -1)}`}
            className="rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-2.5 text-sm text-neutral-300 transition hover:bg-white/[0.08]"
          >
            ← Dia anterior
          </Link>
          <Link
            href={`/contas/reservas?data=${somarDiasISO(dataSelecionada, 1)}`}
            className="rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-2.5 text-sm text-neutral-300 transition hover:bg-white/[0.08]"
          >
            Dia seguinte →
          </Link>
        </div>
      </form>

      <p className="mt-4 text-sm text-neutral-400">
        <span className="font-semibold text-neutral-200">{formatarDataParaRotulo(dataSelecionada, hojeISO)}</span> —{" "}
        {totalDeReservas} reserva(s), {totalDePessoas} pessoa(s) no total, em {contasComReserva.length} conta(s) com
        Reserva ativa.
      </p>

      <div className="mt-6 flex flex-col gap-4">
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

          return (
            <div key={conta.id} className={CLASSE_SECAO}>
              <div className="flex items-center justify-between gap-3">
                <p className={CLASSE_TITULO_SECAO}>{conta.page_name}</p>
                <Link
                  href={`/contas/${conta.id}/reserva`}
                  className="text-xs text-indigo-300 underline-offset-2 hover:underline"
                >
                  Configurar
                </Link>
              </div>

              {reservas.length === 0 ? (
                <p className="mt-3 text-sm text-neutral-500">Nenhuma reserva pra esse dia.</p>
              ) : (
                <div className="mt-3 divide-y divide-neutral-800">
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
          );
        })}
      </div>
    </main>
  );
}
