"use client";

import { useState } from "react";

export type ItemDaColuna = { curto: string; titulo: string; detalhe: string; total: number; parte?: number };

/** Colunas com o valor em cima: toque ou passe o dedo para ver cada uma. `parte` pinta quanto do total foi respondido. */
export function Colunas({ itens, descricao, inicial, altura = 148 }: { itens: ItemDaColuna[]; descricao: string; inicial: number; altura?: number }) {
  const [escolhida, setEscolhida] = useState(Math.min(Math.max(inicial, 0), itens.length - 1));
  const maior = Math.max(1, ...itens.map((i) => i.total));
  const atual = itens[escolhida] ?? itens[0];
  if (!atual) return null;
  const px = (v: number) => (v > 0 ? Math.max(3, Math.round((v / maior) * altura)) : 0);
  const passo = Math.ceil(itens.length / 6);

  return (
    <div>
      <p className="text-sm text-neutral-300" aria-live="polite">
        <span className="font-semibold text-neutral-50">{atual.titulo}</span> · {atual.detalhe}
      </p>
      <div role="group" aria-label={descricao} className="mt-3 flex items-end border-b border-white/15" style={{ height: altura }}>
        {itens.map((i, n) => (
          <button
            key={n}
            type="button"
            aria-label={`${i.titulo}: ${i.detalhe}`}
            aria-pressed={n === escolhida}
            onClick={() => setEscolhida(n)}
            onMouseEnter={() => setEscolhida(n)}
            onFocus={() => setEscolhida(n)}
            className="group flex h-full min-w-0 flex-1 items-end justify-center px-px focus:outline-none sm:px-0.5"
          >
            <span
              className={`relative block w-full max-w-[26px] overflow-hidden rounded-t transition-opacity group-focus-visible:ring-2 group-focus-visible:ring-white ${i.parte === undefined ? "bg-indigo-500" : "bg-neutral-600"} ${n === escolhida ? "" : "opacity-60"}`}
              style={{ height: px(i.total) }}
            >
              {i.parte !== undefined && i.parte > 0 && (
                <span className="absolute inset-x-0 bottom-0 block bg-indigo-500" style={{ height: `${Math.min(100, (i.parte / i.total) * 100)}%` }} />
              )}
            </span>
          </button>
        ))}
      </div>
      <div className="mt-1.5 flex text-[11px] text-neutral-500" aria-hidden="true">
        {itens.map((i, n) => (
          <span key={n} className="relative h-4 min-w-0 flex-1">
            {n % passo === 0 && (
              <span className={`absolute whitespace-nowrap ${n === 0 ? "left-0" : n > itens.length - 2 ? "right-0" : "left-1/2 -translate-x-1/2"}`}>{i.curto}</span>
            )}
          </span>
        ))}
      </div>
    </div>
  );
}
