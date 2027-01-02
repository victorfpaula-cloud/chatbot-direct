"use client";

import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState, useTransition, type KeyboardEvent, type ReactNode } from "react";
import type { Aba } from "@/lib/analises";
import { PERIODOS, type Periodo } from "@/lib/periodosDaFranquia";
import { Foto } from "./Foto";

type UnidadeDoFiltro = { id: string; nome: string; foto: string | null };
const FOCO = "focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-300";

const TrocarAba = createContext<(aba: Aba) => void>(() => {});

/** Um pedaço do painel que leva para a aba com os detalhes dele. */
export function IrParaAba({ aba, className, children }: { aba: Aba; className: string; children: ReactNode }) {
  const trocar = useContext(TrocarAba);
  return <button type="button" onClick={() => trocar(aba)} className={`${className} ${FOCO}`}>{children}</button>;
}

/** Filtros e conteúdo juntos: o toque marca na hora, e os números antigos ficam na tela até os novos chegarem. */
export function MolduraDoPainel({ unidades, base, periodo, unidadeId, abas }: { unidades: UnidadeDoFiltro[]; base: string; periodo: Periodo; unidadeId: string; abas: { chave: Aba; rotulo: string; conteudo: ReactNode }[] }) {
  const router = useRouter();
  const [carregando, iniciar] = useTransition();
  const [escolha, setEscolha] = useState({ periodo, unidadeId });
  // Voltar do navegador também muda o filtro.
  useEffect(() => setEscolha({ periodo, unidadeId }), [periodo, unidadeId]);

  function ir(nova: { periodo: Periodo; unidadeId: string }) {
    setEscolha(nova);
    iniciar(() => router.push(`${base}?periodo=${nova.periodo}${nova.unidadeId ? `&unidade=${nova.unidadeId}` : ""}`, { scroll: false }));
  }
  const [pedida, setPedida] = useState<Aba>("resumo");
  const aba = abas.some((a) => a.chave === pedida) ? pedida : abas[0].chave;
  const topo = useRef<HTMLDivElement>(null);
  function trocar(nova: Aba) {
    setPedida(nova);
    // Quem trocou lá de baixo volta para o começo da aba nova.
    if (topo.current && topo.current.getBoundingClientRect().top < 0) topo.current.scrollIntoView({ block: "start" });
  }
  function setas(e: KeyboardEvent) {
    const passo = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!passo) return;
    e.preventDefault();
    const nova = abas[(abas.findIndex((a) => a.chave === aba) + passo + abas.length) % abas.length].chave;
    setPedida(nova);
    document.getElementById(`aba-${nova}`)?.focus();
  }
  const posicao = PERIODOS.findIndex((p) => p.chave === escolha.periodo);

  return (
    <TrocarAba.Provider value={trocar}>
      <div ref={topo} className="flex scroll-mt-4 flex-col gap-4">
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
        <div className="flex flex-col gap-4 lg:flex-row-reverse lg:items-end lg:justify-between lg:border-b lg:border-white/10">
        <div role="group" aria-label="Período" className="relative grid grid-cols-5 rounded-2xl bg-white/[0.07] p-1 lg:mb-3 lg:w-[400px]">
          <span aria-hidden="true" className="absolute bottom-1 left-1 top-1 rounded-xl bg-indigo-500 shadow-[0_6px_20px_-6px_rgba(99,102,241,0.9)] transition-transform duration-300 ease-out motion-reduce:transition-none"
            style={{ width: "calc((100% - 8px) / 5)", transform: `translateX(${posicao * 100}%)` }} />
          {PERIODOS.map((p) => (
            <button key={p.chave} type="button" aria-pressed={p.chave === escolha.periodo} onClick={() => ir({ ...escolha, periodo: p.chave })}
              className={`relative h-10 whitespace-nowrap rounded-xl text-[13px] font-medium transition-colors sm:text-sm ${p.chave === escolha.periodo ? "text-white" : "text-neutral-400 hover:text-neutral-100"} ${FOCO}`}>{p.rotulo}</button>
          ))}
        </div>
        {abas.length > 1 && (
          <div role="tablist" aria-label="Partes do painel" onKeyDown={setas} className="flex justify-between border-b border-white/10 lg:justify-start lg:gap-7 lg:border-0">
            {abas.map((a) => (
              <button key={a.chave} id={`aba-${a.chave}`} type="button" role="tab" aria-selected={a.chave === aba} aria-controls={`parte-${a.chave}`} tabIndex={a.chave === aba ? 0 : -1} onClick={() => setPedida(a.chave)}
                className={`relative h-12 rounded-t-lg text-[14px] font-medium transition-colors min-[380px]:text-[15px] lg:text-base ${a.chave === aba ? "text-white" : "text-neutral-400 hover:text-neutral-100"} ${FOCO}`}>
                {a.rotulo}
                <span aria-hidden="true" className={`absolute inset-x-0 -bottom-px h-[3px] rounded-full bg-indigo-400 transition-transform duration-200 motion-reduce:transition-none ${a.chave === aba ? "" : "scale-x-0"}`} />
              </button>
            ))}
          </div>
        )}
        </div>
      </div>
      <div aria-busy={carregando} className={`mt-5 transition-opacity duration-200 ${carregando ? "opacity-50" : ""}`}>
        {abas.map((a) => <div key={a.chave} id={`parte-${a.chave}`} role="tabpanel" aria-labelledby={`aba-${a.chave}`} hidden={a.chave !== aba}>{a.conteudo}</div>)}
      </div>
    </TrocarAba.Provider>
  );
}
