"use client";

import { useEffect, useState } from "react";

// Mostra uma seção da tela de Reserva por vez. As outras seções continuam no DOM (só ganham a
// classe "hidden"), dentro do MESMO <form> — então o "Salvar" continua enviando todos os campos.
const ABAS: { id: string; rotulo: string; tambem?: string[] }[] = [
  { id: "hoje", rotulo: "Hoje" },
  { id: "capacidade", rotulo: "Capacidade" },
  { id: "regras", rotulo: "Regras" },
  { id: "mensagens", rotulo: "Mensagens" },
  { id: "avisos", rotulo: "Extras", tambem: ["link"] },
];

export default function AbasDaReserva() {
  const [aba, setAba] = useState("hoje");

  useEffect(() => {
    for (const a of ABAS) {
      for (const id of [a.id, ...(a.tambem ?? [])]) document.getElementById(id)?.classList.toggle("hidden", a.id !== aba);
    }
  }, [aba]);

  // "Horário de funcionamento" só vale no modo "Por horário livre": no modo "Por período" o bloco
  // some da tela, mas continua no formulário (só ganha "hidden"), então salvar não perde nada.
  useEffect(() => {
    const select = document.querySelector<HTMLSelectElement>('select[name="reserva_modo"]');
    if (!select) return;
    const aplicar = () => {
      document.querySelectorAll("[data-so-modo-horario]").forEach((el) => el.classList.toggle("hidden", select.value !== "horario"));
      document.querySelectorAll("[data-so-modo-periodo]").forEach((el) => el.classList.toggle("hidden", select.value === "horario"));
    };
    aplicar();
    select.addEventListener("change", aplicar);
    return () => select.removeEventListener("change", aplicar);
  }, []);

  return (
    <div role="tablist" aria-label="Seções da reserva" className="grid grid-cols-3 gap-1 rounded-xl border border-neutral-800 bg-neutral-900/40 p-1 sm:grid-cols-5">
      {ABAS.map((a) => (
        <button
          key={a.id}
          type="button"
          role="tab"
          aria-selected={aba === a.id}
          onClick={() => setAba(a.id)}
          className={`rounded-lg px-1 py-2.5 text-center text-[13px] transition ${
            aba === a.id ? "bg-indigo-500 font-medium text-white" : "text-neutral-300 hover:bg-neutral-800"
          }`}
        >
          {a.rotulo}
        </button>
      ))}
    </div>
  );
}
