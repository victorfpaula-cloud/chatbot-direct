"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition, type ReactNode } from "react";
import { PERIODOS, type Periodo } from "@/lib/periodosDaFranquia";
import { Foto } from "./Foto";

type UnidadeDoFiltro = { id: string; nome: string; foto: string | null };
const FOCO = "focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-300";

/** Filtros e conteúdo juntos: o toque marca na hora, e os números antigos ficam na tela até os novos chegarem. */
export function MolduraDoPainel({ unidades, base, periodo, unidadeId, children }: { unidades: UnidadeDoFiltro[]; base: string; periodo: Periodo; unidadeId: string; children: ReactNode }) {
  const router = useRouter();
  const [carregando, iniciar] = useTransition();
  const [escolha, setEscolha] = useState({ periodo, unidadeId });
  // Voltar do navegador também muda o filtro.
  useEffect(() => setEscolha({ periodo, unidadeId }), [periodo, unidadeId]);

  function ir(nova: { periodo: Periodo; unidadeId: string }) {
    setEscolha(nova);
    iniciar(() => router.push(`${base}?periodo=${nova.periodo}${nova.unidadeId ? `&unidade=${nova.unidadeId}` : ""}`, { scroll: false }));
  }
  const posicao = PERIODOS.findIndex((p) => p.chave === escolha.periodo);

  return (
    <>
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        {unidades.length > 1 && (unidades.length > 6 ? (
          <select id="unidade" aria-label="Unidade" value={escolha.unidadeId} onChange={(e) => ir({ ...escolha, unidadeId: e.target.value })}
            className={`h-12 w-full rounded-2xl border border-white/10 bg-neutral-900 px-4 text-base text-neutral-100 lg:w-72 ${FOCO}`}>
            <option value="">Todas as unidades</option>
            {unidades.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
          </select>
        ) : (
          <div role="group" aria-label="Unidade" className="flex flex-wrap gap-2">
            {[{ id: "", nome: "Todas", foto: null }, ...unidades].map((u) => {
              const ativa = u.id === escolha.unidadeId;
              return (
                <button key={u.id} type="button" aria-pressed={ativa} onClick={() => ir({ ...escolha, unidadeId: u.id })}
                  className={`flex h-11 items-center gap-2.5 rounded-full border pr-4 text-[15px] font-medium transition-colors ${u.id ? "pl-1.5" : "pl-4"} ${ativa ? "border-white bg-white text-neutral-950" : "border-white/15 text-neutral-300 hover:border-white/40 hover:text-white"} ${FOCO}`}>
                  {u.id && <Foto url={u.foto} nome={u.nome} className="h-8 w-8 text-sm" />}
                  {u.nome}
                </button>
              );
            })}
          </div>
        ))}
        <div role="group" aria-label="Período" className="relative grid grid-cols-5 rounded-2xl bg-white/[0.07] p-1 lg:ml-auto lg:w-[440px]">
          <span aria-hidden="true" className="absolute bottom-1 left-1 top-1 rounded-xl bg-indigo-500 shadow-[0_6px_20px_-6px_rgba(99,102,241,0.9)] transition-transform duration-300 ease-out motion-reduce:transition-none"
            style={{ width: "calc((100% - 8px) / 5)", transform: `translateX(${posicao * 100}%)` }} />
          {PERIODOS.map((p) => (
            <button key={p.chave} type="button" aria-pressed={p.chave === escolha.periodo} onClick={() => ir({ ...escolha, periodo: p.chave })}
              className={`relative h-10 whitespace-nowrap rounded-xl text-[13px] font-medium transition-colors sm:text-sm ${p.chave === escolha.periodo ? "text-white" : "text-neutral-400 hover:text-neutral-100"} ${FOCO}`}>{p.rotulo}</button>
          ))}
        </div>
      </div>
      <div aria-busy={carregando} className={`mt-5 transition-opacity duration-200 ${carregando ? "opacity-50" : ""}`}>{children}</div>
    </>
  );
}
