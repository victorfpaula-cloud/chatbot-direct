import Link from "next/link";
import { notFound } from "next/navigation";
import { criarClienteAdmin } from "@/lib/supabase/admin";
import { buscarFranquias, lerPeriodo, montarPainel } from "@/lib/franquia";
import { PainelDaFranquia } from "@/app/franquia/pecas/PainelDaFranquia";

export const dynamic = "force-dynamic";

export default async function PainelDaFranquiaPage({ params, searchParams }: { params: { franquia: string }; searchParams: { periodo?: string; unidade?: string } }) {
  const admin = criarClienteAdmin();
  const [franquia] = await buscarFranquias(admin, params.franquia);
  if (!franquia) notFound();
  const unidadeId = franquia.unidades.find((u) => u.id === searchParams.unidade)?.id;
  const painel = franquia.unidades.length > 0 ? await montarPainel(admin, franquia, lerPeriodo(searchParams.periodo), unidadeId) : null;

  return (
    <main className="mx-auto max-w-5xl px-4 py-6 sm:px-8 sm:py-10">
      <Link href="/contas" className="text-sm text-neutral-400 hover:text-neutral-300">&larr; Voltar pras contas</Link>
      <header className="mb-5 mt-4 flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="break-words text-2xl font-semibold text-neutral-50">{franquia.nome}</h1>
          <p className="mt-0.5 text-sm text-neutral-400">{franquia.unidades.length === 1 ? "1 unidade" : `${franquia.unidades.length} unidades`}</p>
        </div>
        <Link href={`/contas/franquias/${franquia.id}/editar`} className="shrink-0 rounded-xl border border-white/10 bg-white/[0.04] px-4 py-2 text-sm text-neutral-300 transition hover:bg-white/10">Editar</Link>
      </header>
      {painel ? <PainelDaFranquia franquia={franquia} painel={painel} unidadeId={unidadeId} base={`/contas/franquias/${franquia.id}`} admin /> : (
        <p className="text-neutral-400">Escolha as unidades em <Link href={`/contas/franquias/${franquia.id}/editar`} className="text-indigo-300 underline">Editar</Link> para ver os números.</p>
      )}
    </main>
  );
}
