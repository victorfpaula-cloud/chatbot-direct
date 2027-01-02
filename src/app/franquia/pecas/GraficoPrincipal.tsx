"use client";

import { useId, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";

export type PontoDoGrafico = { curto: string; titulo: string; recebidas: number; respondidas: number | null; reservas: number | null };

const n = (v: number) => v.toLocaleString("pt-BR");

/** Curva que passa por todos os pontos sem subir além deles (monótona). */
function curva(pontos: [number, number][]): string {
  if (pontos.length < 2) return "";
  // Com poucos pontos a curva inventaria um meio de caminho que não existe.
  if (pontos.length < 6) return `M${pontos.map((p) => p.join(" ")).join("L")}`;
  const inclinacao = pontos.slice(1).map(([x, y], i) => (y - pontos[i][1]) / (x - pontos[i][0]));
  const tangente = pontos.map((_, i) => {
    const a = inclinacao[i - 1], b = inclinacao[i];
    if (a === undefined) return b;
    if (b === undefined) return a;
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  });
  return pontos.slice(1).reduce((d, [x, y], i) => {
    const [x0, y0] = pontos[i];
    const h = (x - x0) / 3;
    return `${d}C${x0 + h} ${y0 + h * tangente[i]} ${x - h} ${y - h * tangente[i + 1]} ${x} ${y}`;
  }, `M${pontos[0][0]} ${pontos[0][1]}`);
}

/** O número grande e a curva são uma peça só: passar o dedo troca o número pelo daquele dia. */
export function GraficoPrincipal({ pontos, total, respondidas, comparacao }: { pontos: PontoDoGrafico[]; total: number; respondidas: number; comparacao: ReactNode }) {
  const id = useId();
  const area = useRef<HTMLDivElement>(null);
  const [atual, setAtual] = useState<number | null>(null);
  const ponto = atual === null ? null : pontos[atual];
  const maior = Math.max(1, ...pontos.map((p) => p.recebidas)) * 1.06;
  const x = (i: number) => (pontos.length > 1 ? (i / (pontos.length - 1)) * 100 : 50);
  const y = (v: number) => 100 - (v / maior) * 100;
  const linha = (valor: (p: PontoDoGrafico) => number) => curva(pontos.map((p, i) => [x(i), y(valor(p))]));
  const recebidas = linha((p) => p.recebidas);
  const temRespondidas = pontos.some((p) => p.respondidas !== null);
  const preenchida = temRespondidas ? linha((p) => p.respondidas ?? 0) : recebidas;
  const passo = Math.max(1, Math.ceil((pontos.length - 1) / 5));
  const marcas = pontos.map((_, i) => i).filter((i) => i % passo === 0 && (i === 0 || pontos.length - 1 - i >= passo * 0.6)).concat(pontos.length > 1 ? [pontos.length - 1] : []);

  function seguir(e: PointerEvent) {
    const r = area.current!.getBoundingClientRect();
    setAtual(Math.min(pontos.length - 1, Math.max(0, Math.round(((e.clientX - r.left) / r.width) * (pontos.length - 1)))));
  }
  function teclado(e: KeyboardEvent) {
    const passos: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1 };
    if (e.key === "Escape") setAtual(null);
    if (!passos[e.key]) return;
    e.preventDefault();
    setAtual((a) => Math.min(pontos.length - 1, Math.max(0, (a ?? pontos.length) + passos[e.key])));
  }

  return (
    <div>
      <div className="flex min-h-[116px] items-start justify-between gap-3">
        <div>
          <p className="text-[15px] text-neutral-300">{ponto ? ponto.titulo : "Mensagens recebidas"}</p>
          <p className="mt-1 text-[56px] font-semibold leading-none tracking-tight text-white tabular-nums sm:text-[68px]">{n(ponto ? ponto.recebidas : total)}</p>
          <p className="mt-2 text-[15px] text-neutral-300">
            {ponto
              ? [ponto.respondidas === null ? null : `${n(ponto.respondidas)} ${ponto.respondidas === 1 ? "respondida" : "respondidas"}`, ponto.reservas === null ? null : `${n(ponto.reservas)} ${ponto.reservas === 1 ? "reserva" : "reservas"}`].filter(Boolean).join(" e ") || "mensagens recebidas"
              : `${n(respondidas)} ${respondidas === 1 ? "respondida" : "respondidas"} pelo bot`}
          </p>
        </div>
        {ponto ? (
          <button type="button" onClick={() => setAtual(null)} className="h-10 shrink-0 rounded-full border border-white/20 px-4 text-sm text-neutral-200 hover:border-white/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-300">Ver total</button>
        ) : comparacao}
      </div>

      {pontos.length > 1 && (
        <>
          <div
            ref={area}
            role="slider"
            tabIndex={0}
            aria-label="Mensagens ao longo do período. Use as setas para ver cada ponto."
            aria-valuemin={1}
            aria-valuemax={pontos.length}
            aria-valuenow={(atual ?? pontos.length - 1) + 1}
            aria-valuetext={ponto ? `${ponto.titulo}: ${n(ponto.recebidas)} recebidas${ponto.respondidas === null ? "" : `, ${n(ponto.respondidas)} respondidas`}` : `Total: ${n(total)} recebidas`}
            onPointerDown={seguir}
            onPointerMove={(e) => (e.pointerType === "mouse" || e.buttons > 0) && seguir(e)}
            onPointerLeave={(e) => e.pointerType === "mouse" && setAtual(null)}
            onKeyDown={teclado}
            className="relative mt-5 h-44 cursor-crosshair touch-pan-y select-none rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-300 sm:h-56"
          >
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" className="franquia-revela absolute inset-0 h-full w-full overflow-visible">
              <defs>
                <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" stopColor="#6366f1" stopOpacity="0.85" />
                  <stop offset="1" stopColor="#6366f1" stopOpacity="0.08" />
                </linearGradient>
              </defs>
              {[25, 50, 75].map((g) => <line key={g} x1="0" x2="100" y1={g} y2={g} stroke="#fff" strokeOpacity="0.06" vectorEffect="non-scaling-stroke" />)}
              <path d={`${preenchida}L100 100L0 100Z`} fill={`url(#${id})`} />
              {temRespondidas && <path d={preenchida} fill="none" stroke="#818cf8" strokeWidth="2" vectorEffect="non-scaling-stroke" />}
              <path d={recebidas} fill="none" stroke="#f5f5ff" strokeWidth="2.5" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
            </svg>
            <div aria-hidden="true" className="absolute inset-x-0 bottom-0 h-px bg-white/15" />
            {ponto && (
              <div aria-hidden="true" className="pointer-events-none absolute inset-y-0" style={{ left: `${x(atual!)}%` }}>
                <div className="absolute inset-y-0 w-px bg-white/50" />
                <div className="absolute -ml-[7px] -mt-[7px] h-3.5 w-3.5 rounded-full border-[3px] border-[#12121c] bg-white" style={{ top: `${y(ponto.recebidas)}%` }} />
                {ponto.respondidas !== null && <div className="absolute -ml-[7px] -mt-[7px] h-3.5 w-3.5 rounded-full border-[3px] border-[#12121c] bg-indigo-400" style={{ top: `${y(ponto.respondidas)}%` }} />}
              </div>
            )}
          </div>
          <div className="relative mt-2 h-4 text-xs text-neutral-400" aria-hidden="true">
            {marcas.map((i) => <span key={i} className={`absolute whitespace-nowrap ${i === 0 ? "" : i === pontos.length - 1 ? "-translate-x-full" : "-translate-x-1/2"}`} style={{ left: `${x(i)}%` }}>{pontos[i].curto}</span>)}
          </div>
          {temRespondidas && (
            <div className="mt-4 flex flex-wrap gap-x-5 gap-y-1.5 text-[13px] text-neutral-300">
              <span className="flex items-center gap-2"><span className="h-[3px] w-4 rounded bg-[#f5f5ff]" />Recebidas</span>
              <span className="flex items-center gap-2"><span className="h-3 w-4 rounded-sm bg-indigo-500" />Respondidas pelo bot</span>
            </div>
          )}
        </>
      )}
    </div>
  );
}
