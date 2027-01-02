"use client";

import { useState } from "react";

export type Medida = { chave: string; rotulo: string; explica: string; media: { valor: number; texto: string } | null; menorMelhor?: boolean; itens: { id: string; nome: string; valor: number | null; texto: string }[] };

/** Uma medida por vez, com as unidades em ordem e a marca da média da rede. */
export function Ranking({ medidas }: { medidas: Medida[] }) {
  const [chave, setChave] = useState(medidas[0].chave);
  const m = medidas.find((x) => x.chave === chave) ?? medidas[0];
  const maior = Math.max(1, m.media?.valor ?? 0, ...m.itens.map((i) => i.valor ?? 0));
  const lista = [...m.itens].sort((a, b) => (a.valor === null ? 1 : b.valor === null ? -1 : m.menorMelhor ? a.valor - b.valor : b.valor - a.valor));
  return (
    <div>
      <div role="group" aria-label="O que comparar" className="flex flex-wrap gap-2">
        {medidas.map((x) => (
          <button key={x.chave} type="button" aria-pressed={x.chave === m.chave} onClick={() => setChave(x.chave)}
            className={`h-10 rounded-full border px-4 text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-300 ${x.chave === m.chave ? "border-white bg-white text-neutral-950" : "border-white/15 text-neutral-300 hover:border-white/40 hover:text-white"}`}>{x.rotulo}</button>
        ))}
      </div>
      <p className="mt-4 text-sm text-neutral-400">{m.explica}</p>
      <ol className="mt-4 flex flex-col gap-4">
        {lista.map((i, k) => (
          <li key={i.id}>
            <div className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 break-words text-[15px] text-neutral-100"><span className="mr-2.5 tabular-nums text-neutral-500">{k + 1}</span>{i.nome}</span>
              <span className="shrink-0 text-xl font-semibold text-white">{i.texto}</span>
            </div>
            <div className="relative mt-2 h-3 rounded-full bg-white/[0.07]">
              <div className={`h-3 rounded-full transition-[width] duration-500 ease-out motion-reduce:transition-none ${k === 0 && i.valor !== null ? "bg-indigo-400" : "bg-indigo-500/60"}`} style={{ width: `${((i.valor ?? 0) / maior) * 100}%` }} />
              {m.media && <span aria-hidden="true" className="absolute -bottom-1 -top-1 w-0.5 rounded bg-amber-400" style={{ left: `calc(${(m.media.valor / maior) * 100}% - 1px)` }} />}
            </div>
          </li>
        ))}
      </ol>
      {m.media && <p className="mt-4 flex items-center gap-2 text-[13px] text-neutral-300"><span aria-hidden="true" className="h-3.5 w-0.5 rounded bg-amber-400" />{m.media.texto}</p>}
    </div>
  );
}
