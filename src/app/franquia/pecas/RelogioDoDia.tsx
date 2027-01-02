"use client";

import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

const CENTRO = 130;
const DENTRO = 62;
const FORA = 106;
const ponto = (raio: number, graus: number) => {
  const r = ((graus - 90) * Math.PI) / 180;
  return `${(CENTRO + raio * Math.cos(r)).toFixed(2)} ${(CENTRO + raio * Math.sin(r)).toFixed(2)}`;
};
const fatia = (raio: number, h: number) => {
  const a = h * 15 + 1.1, b = h * 15 + 13.9;
  return `M${ponto(DENTRO, a)}L${ponto(raio, a)}A${raio} ${raio} 0 0 1 ${ponto(raio, b)}L${ponto(DENTRO, b)}A${DENTRO} ${DENTRO} 0 0 0 ${ponto(DENTRO, a)}Z`;
};
const comercial = (h: number) => h >= 9 && h < 18;

/** As 24 horas em volta do relógio: claro é horário comercial, índigo é quando só o bot costuma estar. */
export function RelogioDoDia({ horas, fora }: { horas: number[]; fora: number | null }) {
  const svg = useRef<SVGSVGElement>(null);
  const [hora, setHora] = useState<number | null>(null);
  const maior = Math.max(1, ...horas);

  function seguir(e: PointerEvent) {
    const r = svg.current!.getBoundingClientRect();
    const dx = e.clientX - r.left - r.width / 2, dy = e.clientY - r.top - r.height / 2;
    if (Math.hypot(dx, dy) < (r.width * 50) / 260) return setHora(null);
    setHora(Math.floor((((Math.atan2(dy, dx) * 180) / Math.PI + 450) % 360) / 15));
  }
  function teclado(e: KeyboardEvent) {
    if (e.key === "Escape") setHora(null);
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    setHora((h) => ((h ?? (e.key === "ArrowRight" ? 23 : 0)) + (e.key === "ArrowRight" ? 1 : 23)) % 24);
  }

  return (
    <div className="flex flex-col items-center">
      <svg
        ref={svg}
        viewBox="0 0 260 260"
        role="slider"
        tabIndex={0}
        aria-label="Mensagens por hora do dia. Use as setas para ver cada hora."
        aria-valuemin={0}
        aria-valuemax={23}
        aria-valuenow={hora ?? 0}
        aria-valuetext={hora === null ? "Nenhuma hora escolhida" : `${hora}h às ${(hora + 1) % 24}h: ${horas[hora]} mensagens`}
        onPointerDown={seguir}
        onPointerMove={(e) => (e.pointerType === "mouse" || e.buttons > 0) && seguir(e)}
        onPointerLeave={(e) => e.pointerType === "mouse" && setHora(null)}
        onKeyDown={teclado}
        className="w-full max-w-[300px] cursor-pointer touch-pan-y select-none rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-300"
      >
        {horas.map((v, h) => (
          <g key={h}>
            <path d={fatia(FORA, h)} fill="#fff" fillOpacity={hora === h ? 0.16 : 0.045} />
            {v > 0 && <path d={fatia(DENTRO + Math.max(4, Math.sqrt(v / maior) * (FORA - DENTRO)), h)} fill={comercial(h) ? "#c7d2fe" : "#6366f1"} stroke={hora === h ? "#fff" : "none"} strokeWidth="1.5" />}
          </g>
        ))}
        {[0, 6, 12, 18].map((h) => {
          const [px, py] = ponto(121, h * 15).split(" ");
          return <text key={h} x={px} y={Number(py) + 4} textAnchor="middle" fontSize="12" fill="#a3a3a3">{h}h</text>;
        })}
        <text x={CENTRO} y={CENTRO + 4} textAnchor="middle" fontSize="32" fontWeight="600" fill="#fff">{hora === null ? (fora === null ? "–" : `${fora}%`) : horas[hora]}</text>
        <text x={CENTRO} y={CENTRO + 23} textAnchor="middle" fontSize="12" fill="#d4d4d4">{hora === null ? "fora do horário" : `${hora}h às ${(hora + 1) % 24}h`}</text>
      </svg>
      <div className="mt-4 flex flex-wrap justify-center gap-x-5 gap-y-1.5 text-[13px] text-neutral-300">
        <span className="flex items-center gap-2"><span className="h-3 w-3 rounded-sm bg-indigo-200" />9h às 18h</span>
        <span className="flex items-center gap-2"><span className="h-3 w-3 rounded-sm bg-indigo-500" />Noite e madrugada</span>
      </div>
    </div>
  );
}
