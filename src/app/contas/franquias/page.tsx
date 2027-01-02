import Link from "next/link";
import { criarClienteAdmin } from "@/lib/supabase/admin";
import { buscarFranquias } from "@/lib/franquia";
import { CLASSE_AVISO_ERRO, CLASSE_AVISO_SALVO, CLASSE_BOTAO_SALVAR, CLASSE_CAMPO, CLASSE_SECAO, CLASSE_TITULO_SECAO } from "../[id]/estilosDeCampo";

export const dynamic = "force-dynamic";

export default async function FranquiasPage({ searchParams }: { searchParams: { erro?: string; desfeita?: string } }) {
  const franquias = await buscarFranquias(criarClienteAdmin()).catch(() => null);

  return (
    <main className="mx-auto max-w-3xl px-4 py-6 sm:px-6 sm:py-10">
      <Link href="/contas" className="text-sm text-neutral-400 hover:text-neutral-300">&larr; Voltar pras contas</Link>
      <h1 className="mt-4 text-2xl font-semibold text-neutral-50">Área da franquia</h1>
      <p className="mt-1.5 text-sm text-neutral-400">Junte as unidades da mesma marca e veja todas num painel só.</p>

      {(searchParams.erro || !franquias) && <div className={CLASSE_AVISO_ERRO}>{searchParams.erro ?? "Não deu para carregar a lista agora."}</div>}
      {searchParams.desfeita && <div className={CLASSE_AVISO_SALVO}>Franquia desfeita. As contas continuam normais, fora do grupo.</div>}

      {franquias && franquias.length > 0 && (
        <ul className="mt-5 flex flex-col gap-3">
          {franquias.map((f) => (
            <li key={f.id} className={`${CLASSE_SECAO} flex flex-col gap-4 !p-4 sm:flex-row sm:items-center sm:justify-between`}>
              <div className="min-w-0">
                <p className="break-words text-lg font-semibold text-neutral-50">{f.nome}</p>
                <p className="mt-0.5 text-sm text-neutral-400">{f.unidades.length === 0 ? "Nenhuma unidade ainda" : f.unidades.map((u) => u.nome).join(", ")}</p>
              </div>
              <div className="flex shrink-0 gap-2">
                {f.unidades.length > 0 && <Link href={`/contas/franquias/${f.id}`} className="flex-1 rounded-xl bg-indigo-500 px-5 py-2.5 text-center text-sm font-semibold text-white transition hover:bg-indigo-400">Ver painel</Link>}
                <Link href={`/contas/franquias/${f.id}/editar`} className={`${CLASSE_BOTAO_SALVAR} !mt-0 flex-1 !self-auto text-center`}>Editar</Link>
              </div>
            </li>
          ))}
        </ul>
      )}

      <form action="/api/contas/franquias" method="POST" className={`${CLASSE_SECAO} mt-5 !p-4`}>
        <input type="hidden" name="acao" value="criar" />
        <label htmlFor="nome" className={CLASSE_TITULO_SECAO}>Nova franquia</label>
        <div className="mt-1.5 flex flex-col gap-2 sm:flex-row sm:items-end">
          <input id="nome" name="nome" required maxLength={80} placeholder="Nome da marca" className={`${CLASSE_CAMPO} flex-1`} />
          <button type="submit" className={`${CLASSE_BOTAO_SALVAR} !mt-0 w-full shrink-0 sm:w-auto`}>Criar</button>
        </div>
      </form>
    </main>
  );
}
