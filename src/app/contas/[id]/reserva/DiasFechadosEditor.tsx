"use client";

import { useState } from "react";

const DIAS = [
  { valor: 0, rotulo: "Dom" },
  { valor: 1, rotulo: "Seg" },
  { valor: 2, rotulo: "Ter" },
  { valor: 3, rotulo: "Qua" },
  { valor: 4, rotulo: "Qui" },
  { valor: 5, rotulo: "Sex" },
  { valor: 6, rotulo: "Sáb" },
];

/**
 * Dias da semana sem reserva nenhuma (ex: Bar do Rodi, fechado todo domingo) — só vale no modo
 * "Por período" (ver diaDaSemanaFechado em src/lib/reservas.ts; no modo "Por horário livre" quem
 * já decide isso é o editor de Horário de funcionamento, logo abaixo). Pílulas marcadas = dias
 * FECHADOS, alimentando um campo escondido com os números separados por vírgula (0=domingo ...
 * 6=sábado, mesmo padrão de Date.getDay()).
 */
export default function DiasFechadosEditor({
  nome,
  valorInicial,
}: {
  nome: string;
  valorInicial: number[];
}) {
  const [fechados, setFechados] = useState<Set<number>>(new Set(valorInicial));

  function alternar(dia: number) {
    setFechados((atual) => {
      const novo = new Set(atual);
      if (novo.has(dia)) novo.delete(dia);
      else novo.add(dia);
      return novo;
    });
  }

  return (
    <div>
      <input type="hidden" name={nome} value={Array.from(fechados).sort().join(",")} />
      <div className="flex flex-wrap gap-2">
        {DIAS.map((dia) => {
          const ativo = fechados.has(dia.valor);
          return (
            <button
              key={dia.valor}
              type="button"
              onClick={() => alternar(dia.valor)}
              aria-pressed={ativo}
              className={`rounded-full border px-3.5 py-1.5 text-sm font-medium transition ${
                ativo
                  ? "border-red-700/50 bg-red-950/40 text-red-300"
                  : "border-white/10 bg-black/20 text-neutral-400 hover:border-white/20"
              }`}
            >
              {dia.rotulo}
            </button>
          );
        })}
      </div>
      <p className="mt-2 text-xs text-neutral-500">
        {fechados.size === 0 ? "Nenhum dia fechado — atende todos os dias da semana." : "Marcado em vermelho = fechado nesse dia."}
      </p>
    </div>
  );
}
