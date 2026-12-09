"use client";

import { useEffect, useId, useState } from "react";
import { ehEpocaDeNatal } from "@/lib/natal";

/**
 * Gorrinho de Natal no cantinho do avatar do cliente (pedido do Victor, dezembro/2026). Fica
 * dentro de um wrapper `relative` do tamanho do avatar (ver CartaoDeReserva), pendurado no alto à
 * direita, inclinado, com a barra de pelo por cima da curva do círculo. Só aparece de 1º a 24 de
 * dezembro (ver src/lib/natal.ts) — decidido DEPOIS de montar (useEffect), pra servidor e cliente
 * renderizarem a mesma coisa na primeira passada e não dar erro de hidratação.
 */
export function GorroDeNatal({ apagado = false }: { apagado?: boolean }) {
  const [ativo, setAtivo] = useState(false);
  const id = useId().replace(/:/g, "");

  useEffect(() => {
    setAtivo(ehEpocaDeNatal());
  }, []);

  if (!ativo) return null;

  const idVermelho = `gv-${id}`;
  const idPelo = `gp-${id}`;

  return (
    <svg
      viewBox="0 0 48 40"
      aria-hidden="true"
      className={`pointer-events-none absolute ${apagado ? "opacity-40" : ""}`}
      style={{
        width: 40,
        height: 33,
        top: -19,
        right: -7,
        transform: "rotate(28deg)",
        transformOrigin: "44% 77%",
        filter: "drop-shadow(0 1.5px 1.5px rgba(0,0,0,0.5))",
      }}
    >
      <defs>
        <linearGradient id={idVermelho} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#ef4650" />
          <stop offset="1" stopColor="#c0222c" />
        </linearGradient>
        <linearGradient id={idPelo} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.6" stopColor="#f3efe9" />
          <stop offset="1" stopColor="#d9d3ca" />
        </linearGradient>
      </defs>
      <path
        d="M8 29 C9 15 18 5 29 6.5 C36 7.5 40.5 12 42 19.5 C38.5 17.5 35 19.5 33.5 29 Z"
        fill={`url(#${idVermelho})`}
      />
      <path
        d="M12 27 C13 17 19 10 27 9.5"
        fill="none"
        stroke="#ff8a90"
        strokeWidth="1.4"
        strokeLinecap="round"
        opacity="0.5"
      />
      <rect x="3.5" y="26" width="35" height="9.5" rx="4.75" fill={`url(#${idPelo})`} />
      <circle cx="42" cy="21.5" r="4.6" fill={`url(#${idPelo})`} />
    </svg>
  );
}
