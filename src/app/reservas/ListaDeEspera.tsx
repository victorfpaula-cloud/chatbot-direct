import { criarClienteAdmin } from "@/lib/supabase/admin";
import { STATUS_ATIVOS_DA_ESPERA } from "@/lib/listaDeEspera";
import { CLASSE_CARTAO_DO_DIA, linkDoWhatsapp } from "./reservasCompartilhado";

const ROTULO_DO_STATUS: Record<string, string> = {
  aguardando: "Esperando vaga",
  avisado: "Vaga oferecida no Direct",
  equipe: "Abriu vaga: chame no WhatsApp",
};

/** Quem espera vaga de hoje em diante. Não aparece quando a lista está vazia. */
export async function ListaDeEspera({ contaIds, hoje, voltarPara }: { contaIds: string[]; hoje: string; voltarPara: string }) {
  const { data } = await criarClienteAdmin()
    .from("chatbot_lista_espera")
    .select("id, cliente_nome, cliente_username, whatsapp, data_reserva, periodo, quantidade_pessoas, status")
    .in("account_id", contaIds)
    .in("status", STATUS_ATIVOS_DA_ESPERA)
    .gte("data_reserva", hoje)
    .order("data_reserva", { ascending: true })
    .order("criado_em", { ascending: true })
    .limit(100);
  if (!data?.length) return null;

  return (
    <section className={`mt-6 ${CLASSE_CARTAO_DO_DIA}`}>
      <h2 className="border-b border-indigo-500/15 px-4 py-3 text-base font-semibold text-neutral-100">
        Lista de espera ({data.length})
      </h2>
      <ul className="divide-y divide-indigo-500/10">
        {data.map((p) => {
          const [, mes, dia] = p.data_reserva.split("-");
          const periodo = p.periodo === "almoco" ? "almoço" : p.periodo;
          return (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <p className="break-words text-sm font-medium text-neutral-100">
                  {p.cliente_nome ?? p.cliente_username ?? "Cliente"} · {p.quantidade_pessoas} pessoa(s)
                </p>
                <p className="text-xs text-neutral-400">
                  {dia}/{mes}
                  {periodo ? `, ${periodo}` : ""} ·{" "}
                  <span className={p.status === "equipe" ? "font-medium text-amber-300" : ""}>
                    {ROTULO_DO_STATUS[p.status] ?? p.status}
                  </span>
                </p>
              </div>
              <div className="flex items-center gap-2">
                {p.whatsapp && (
                  <a
                    href={linkDoWhatsapp(p.whatsapp)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex min-h-[44px] items-center rounded-xl border border-white/15 bg-white/10 px-4 text-sm text-neutral-100"
                  >
                    WhatsApp
                  </a>
                )}
                <form action={`/api/reservas/espera/${p.id}/remover`} method="POST">
                  <input type="hidden" name="redirect_to" value={voltarPara} />
                  <button type="submit" className="min-h-[44px] rounded-xl px-3 text-sm text-neutral-400">
                    Remover
                  </button>
                </form>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
