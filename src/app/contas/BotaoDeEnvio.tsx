"use client";

import { useEffect, useState } from "react";

/** Botão de formulário que demora: avisa que está trabalhando e não deixa mandar duas vezes. */
export function BotaoDeEnvio({ rotulo, enviando, className, name, value }: { rotulo: string; enviando: string; className: string; name?: string; value?: string }) {
  const [ocupado, setOcupado] = useState(false);
  useEffect(() => {
    const voltou = () => setOcupado(false);
    window.addEventListener("pageshow", voltou);
    return () => window.removeEventListener("pageshow", voltou);
  }, []);
  return (
    <button
      type="submit"
      name={name}
      value={value}
      aria-disabled={ocupado}
      onClick={(e) => {
        if (ocupado) return e.preventDefault();
        if (e.currentTarget.form?.checkValidity()) setOcupado(true);
      }}
      className={`${className} ${ocupado ? "opacity-60" : ""}`}
    >
      {ocupado ? enviando : rotulo}
    </button>
  );
}
