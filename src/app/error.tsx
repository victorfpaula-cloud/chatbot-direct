"use client";

import { useEffect } from "react";

// Tela amigável quando uma página falha — antes aparecia a mensagem técnica do Next em inglês.
export default function Erro({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <main className="flex min-h-dvh items-center justify-center bg-[#050509] px-6 text-center">
      <div className="max-w-sm">
        <h1 className="text-lg font-semibold text-neutral-100">Não deu pra carregar agora</h1>
        <p className="mt-2 text-sm text-neutral-400">Nada foi perdido. Confere a internet e tenta de novo.</p>
        <button
          type="button"
          onClick={() => reset()}
          className="mt-5 rounded-xl border border-white/10 bg-white/[0.08] px-5 py-3 text-sm font-medium text-neutral-100"
        >
          Tentar de novo
        </button>
      </div>
    </main>
  );
}
