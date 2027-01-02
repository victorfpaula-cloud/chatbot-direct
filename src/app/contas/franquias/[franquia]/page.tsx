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

  const acao = (
    <Link href={`/contas/franquias/${franquia.id}/editar`} className="shrink-0 rounded-full border border-white/20 px-5 py-2.5 text-sm font-medium text-neutral-200 transition-colors hover:border-white/50 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-300">Editar</Link>
  );

  return (
    <main className="mx-auto max-w-6xl px-4 py-6 sm:px-8 sm:py-10">
      <Link href="/contas" className="text-sm text-neutral-400 hover:text-neutral-300">&larr; Voltar pras contas</Link>
      <div className="mt-5" />
      {painel ? <PainelDaFranquia franquia={franquia} painel={painel} unidadeId={unidadeId} base={`/contas/franquias/${franquia.id}`} pdf={`/api/contas/relatorio-pdf?franquia=${franquia.id}`} admin acao={acao} /> : (
        <p className="text-neutral-400">{franquia.nome} ainda não tem unidades. Escolha quais são em <Link href={`/contas/franquias/${franquia.id}/editar`} className="text-indigo-300 underline">Editar</Link> para ver os números.</p>
      )}
    </main>
  );
}
