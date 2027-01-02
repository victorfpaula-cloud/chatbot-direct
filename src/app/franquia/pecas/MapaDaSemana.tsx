"use client";

import { useState, type KeyboardEvent, type PointerEvent } from "react";

const CURTOS = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];
const LONGOS = ["Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado", "Domingo"];

/** Dia da semana × hora: quanto mais claro, mais mensagens. Passar o dedo mostra o número. */
export function MapaDaSemana({ semana }: { semana: number[][] }) {
  const [atual, setAtual] = useState<[number, number] | null>(null);
  const maior = Math.max(1, ...semana.flat());
  const comMovimento = semana[0].map((_, h) => h).filter((h) => semana.some((d) => d[h] > 0));
  const de = Math.min(6, comMovimento[0] ?? 6), ate = Math.max(23, comMovimento[comMovimento.length - 1] ?? 23);
  const horas = Array.from({ length: ate - de + 1 }, (_, i) => de + i);
  const totais = semana.map((d) => d.reduce((a, b) => a + b, 0));
  const grade = { gridTemplateColumns: `2.1rem repeat(${horas.length}, minmax(0, 1fr)) 2.1rem` };
  const valor = atual ? semana[atual[0]][atual[1]] : 0;

  function seguir(e: PointerEvent) {
    const alvo = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-casa]")?.dataset.casa?.split(",").map(Number);
    if (alvo) setAtual([alvo[0], alvo[1]]);
  }
  function teclado(e: KeyboardEvent) {
    const passo: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] };
    if (e.key === "Escape") setAtual(null);
    if (!passo[e.key]) return;
    e.preventDefault();
    setAtual((a) => { const [d, h] = a ?? [0, de]; return [Math.min(6, Math.max(0, d + passo[e.key][0])), Math.min(ate, Math.max(de, h + passo[e.key][1]))]; });
  }

  return (
    <div>
      <p aria-live="polite" className="mb-4 min-h-6 text-[15px] text-neutral-300">
        {atual ? <><span className="font-semibold text-white">{LONGOS[atual[0]]}, das {atual[1]}h às {(atual[1] + 1) % 24}h:</span> {valor} {valor === 1 ? "mensagem" : "mensagens"}</> : "Toque num quadradinho para ver o número."}
      </p>
      <div role="group" tabIndex={0} aria-label="Mensagens por dia da semana e hora. Use as setas para percorrer." onKeyDown={teclado}
        onPointerDown={seguir} onPointerMove={(e) => (e.pointerType === "mouse" || e.buttons > 0) && seguir(e)} onPointerLeave={(e) => e.pointerType === "mouse" && setAtual(null)}
        className="touch-pan-y select-none rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-300">
        {semana.map((dia, d) => (
          <div key={d} className="grid items-center" style={grade}>
            <span className="text-[13px] text-neutral-400">{CURTOS[d]}</span>
            {horas.map((h) => (
              <span key={h} data-casa={`${d},${h}`} className="p-px sm:p-[2px]">
                <span className={`block h-7 rounded-[4px] sm:h-8 sm:rounded-md ${atual?.[0] === d && atual[1] === h ? "ring-2 ring-white" : ""}`}
                  style={{ background: dia[h] ? `color-mix(in srgb, #c7d2fe ${Math.round((dia[h] / maior) * 100)}%, #373180)` : "rgba(255,255,255,0.05)" }} />
              </span>
            ))}
            <span className="text-right text-[13px] font-medium tabular-nums text-neutral-200">{totais[d]}</span>
          </div>
        ))}
        <div className="mt-1.5 grid text-xs text-neutral-400" style={grade} aria-hidden="true">
          <span />
          {horas.map((h) => <span key={h} className="relative h-4">{h % 3 === 0 && <span className="absolute left-1/2 -translate-x-1/2">{h}h</span>}</span>)}
        </div>
      </div>
      <div className="mt-3 flex items-center gap-2 text-xs text-neutral-400" aria-hidden="true">Menos<span className="h-2.5 w-24 rounded-full" style={{ background: "linear-gradient(90deg, #373180, #c7d2fe)" }} />Mais</div>
    </div>
  );
}
