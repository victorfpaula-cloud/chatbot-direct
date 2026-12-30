"use client";

import { usePathname } from "next/navigation";

export default function TelasDaBase({ contaId, duvidas }: { contaId: string; duvidas: number }) {
  const caminho = usePathname();
  const raiz = `/contas/${contaId}/gemini`;
  const telas = [
    { href: raiz, titulo: "Base", legenda: "O que ele sabe" },
    { href: `${raiz}/duvidas`, titulo: "Dúvidas", legenda: "O que ele não soube" },
    { href: `${raiz}/testar`, titulo: "Testar", legenda: "Converse com ele" },
    { href: `${raiz}/jeito`, titulo: "Jeito", legenda: "Como ele fala" },
  ];
  return (
    <nav aria-label="Telas da base do bot" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {telas.map((t) => {
        const ativa = caminho === t.href;
        return (
          <a
            key={t.href}
            href={t.href}
            aria-current={ativa ? "page" : undefined}
            className={`rounded-xl border px-3.5 py-3 transition ${ativa ? "border-indigo-400/50 bg-indigo-500/20" : "border-white/10 bg-white/[0.03] hover:bg-white/[0.07]"}`}
          >
            <span className="flex items-center justify-between gap-2 text-sm font-semibold text-neutral-100">
              {t.titulo}
              {t.titulo === "Dúvidas" && duvidas > 0 && <span className="rounded-full bg-amber-400 px-2 py-0.5 text-[11px] font-bold leading-none text-neutral-950">{duvidas}</span>}
            </span>
            <span className={`mt-0.5 block text-xs ${ativa ? "text-indigo-200" : "text-neutral-400"}`}>{t.legenda}</span>
          </a>
        );
      })}
    </nav>
  );
}
