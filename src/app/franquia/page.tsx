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

  const acao = (
    <form action="/api/franquia/sair" method="POST" className="shrink-0">
      <button type="submit" className="shrink-0 rounded-full border border-white/20 px-5 py-2.5 text-sm font-medium text-neutral-200 transition-colors hover:border-white/50 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-300">Sair</button>
    </form>
  );

  return (
    <main className="mx-auto max-w-6xl px-4 py-6 sm:px-8 sm:py-10">
      {painel ? <PainelDaFranquia franquia={franquia} painel={painel} unidadeId={unidadeId} base="/franquia" pdf="/api/franquia/pdf" acao={acao} /> : <><h1 className="mb-3 text-2xl font-semibold text-neutral-50">{franquia.nome}</h1><p className="text-neutral-400">As unidades ainda não foram ligadas. Assim que estiverem, os números aparecem aqui.</p></>}
    </main>
  );
}
