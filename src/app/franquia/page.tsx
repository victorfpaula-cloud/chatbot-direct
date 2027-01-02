import { redirect } from "next/navigation";
import { criarClienteAdmin } from "@/lib/supabase/admin";
import { buscarFranquias, lerPeriodo, montarPainel } from "@/lib/franquia";
import { franquiaDaSessao } from "@/lib/franquiaAcesso";
import { PainelDaFranquia } from "./pecas/PainelDaFranquia";

export const dynamic = "force-dynamic";

/** O que o franqueador vê: só a franquia do login dele, só números. */
export default async function AreaDaFranquiaPage({ searchParams }: { searchParams: { periodo?: string; unidade?: string } }) {
  const admin = criarClienteAdmin();
  const id = await franquiaDaSessao(admin);
  if (!id) redirect("/franquia/login");
  const [franquia] = await buscarFranquias(admin, id);
  if (!franquia) redirect("/franquia/login");

  // Todas as unidades pausadas: parece um link quebrado, igual ao app da equipe.
  if (franquia.unidades.length > 0 && franquia.unidades.every((u) => !u.ativa)) {
    return (
      <main className="fixed inset-0 z-20 flex items-center justify-center bg-white px-6 text-center text-neutral-900">
        <div>
          <p className="text-sm font-medium text-neutral-500">404</p>
          <h1 className="mt-2 text-xl font-semibold">Página não disponível</h1>
          <p className="mt-2 text-sm text-neutral-600">Entre em contato com o suporte.</p>
        </div>
      </main>
    );
  }

  const unidadeId = franquia.unidades.find((u) => u.id === searchParams.unidade)?.id;
  const painel = franquia.unidades.length > 0 ? await montarPainel(admin, franquia, lerPeriodo(searchParams.periodo), unidadeId) : null;

  return (
    <main className="mx-auto max-w-5xl px-4 py-6 sm:px-8 sm:py-10">
      <header className="mb-5 flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="break-words text-2xl font-semibold text-neutral-50">{franquia.nome}</h1>
          <p className="mt-0.5 text-sm text-neutral-400">{franquia.unidades.length === 1 ? "1 unidade" : `${franquia.unidades.length} unidades`}</p>
        </div>
        <form action="/api/franquia/sair" method="POST">
          <button type="submit" className="rounded-xl border border-white/10 bg-white/[0.04] px-4 py-2 text-sm text-neutral-300 transition hover:bg-white/10">Sair</button>
        </form>
      </header>
      {painel ? <PainelDaFranquia franquia={franquia} painel={painel} unidadeId={unidadeId} base="/franquia" /> : <p className="text-neutral-400">As unidades ainda não foram ligadas. Assim que estiverem, os números aparecem aqui.</p>}
    </main>
  );
}
