import Link from "next/link";
import { headers } from "next/headers";
import { criarClienteAdmin } from "@/lib/supabase/admin";
import { CLASSE_SECAO, CLASSE_TITULO_SECAO } from "../[id]/estilosDeCampo";
import ChavesAgentes from "./ChavesAgentes";

export const dynamic = "force-dynamic";

function quando(iso: string | null) {
  if (!iso) return "nunca";
  return new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

export default async function PaginaAgentes() {
  const admin = criarClienteAdmin();
  const [{ data: chaves }, { data: historico }] = await Promise.all([
    admin.from("chatbot_agent_keys").select("id, nome, prefixo, escopo, criada_em, ultimo_uso").is("revogada_em", null).order("criada_em", { ascending: false }),
    admin.from("chatbot_agent_log").select("id, chave_nome, ferramenta, resumo, ok, criada_em").order("criada_em", { ascending: false }).limit(30),
  ]);
  const h = headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "chatbot-direct.vercel.app";
  const urlMcp = `https://${host}/api/mcp`;

  return (
    <main className="mx-auto max-w-3xl px-3 py-6 sm:px-6 sm:py-10">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Acesso para agentes</h1>
        <Link href="/contas" className="rounded-xl border border-white/10 bg-white/[0.04] px-4 py-2 text-sm text-neutral-300 transition hover:bg-white/[0.08]">
          Voltar
        </Link>
      </div>
      <p className="mt-1 text-xs text-neutral-500">
        Chaves para conectar o Muse (MCP) ao Chatbot Direct. Ele lê e altera as contas, reservas, Gemini e configurações — menos excluir conta.
      </p>

      <section className={`${CLASSE_SECAO} mt-5`}>
        <h2 className={CLASSE_TITULO_SECAO}>Conectar</h2>
        <p className="mt-2 text-xs text-neutral-400">URL do servidor MCP (HTTP):</p>
        <code className="mt-1 block break-all rounded-lg bg-black/30 px-3 py-2 text-xs text-indigo-200">{urlMcp}</code>
        <p className="mt-2 text-xs text-neutral-500">
          Envie a chave no cabeçalho <code className="text-neutral-300">Authorization: Bearer cd_…</code>. Chave “leitura” só consulta; “total” também altera.
        </p>
      </section>

      <ChavesAgentes
        chaves={(chaves ?? []).map((c) => ({ ...c, criada: quando(c.criada_em), uso: quando(c.ultimo_uso) }))}
      />

      <section className={`${CLASSE_SECAO} mt-4`}>
        <h2 className={CLASSE_TITULO_SECAO}>Histórico de ações</h2>
        <p className="mt-1 text-xs text-neutral-500">O que o Muse alterou (e erros) — as 30 mais recentes.</p>
        {(historico ?? []).length === 0 ? (
          <p className="mt-3 text-sm text-neutral-500">Nada ainda.</p>
        ) : (
          <ul className="mt-3 divide-y divide-white/5">
            {(historico ?? []).map((l) => (
              <li key={l.id} className="py-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className={`font-medium ${l.ok ? "text-neutral-200" : "text-red-300"}`}>{l.ferramenta}{l.ok ? "" : " (erro)"}</span>
                  <span className="shrink-0 text-neutral-500">{quando(l.criada_em)}</span>
                </div>
                <div className="text-neutral-500">{l.chave_nome}</div>
                {l.resumo && <div className="mt-0.5 break-all text-neutral-600">{l.resumo}</div>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
