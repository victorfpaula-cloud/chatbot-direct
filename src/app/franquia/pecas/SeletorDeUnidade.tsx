"use client";

import { useRouter } from "next/navigation";

/** Para franquia com muitas unidades: lista do próprio celular, no lugar de um botão para cada uma. */
export function SeletorDeUnidade({ unidades, atual, base, periodo }: { unidades: { id: string; nome: string }[]; atual: string; base: string; periodo: string }) {
  const router = useRouter();
  return (
    <select
      id="unidade"
      aria-label="Unidade"
      defaultValue={atual}
      onChange={(e) => router.push(`${base}?periodo=${periodo}${e.target.value ? `&unidade=${e.target.value}` : ""}`)}
      className="w-full rounded-xl border border-white/10 bg-neutral-900 px-3.5 py-2.5 text-base text-neutral-100 sm:w-auto sm:text-sm"
    >
      <option value="">Todas as unidades</option>
      {unidades.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
    </select>
  );
}
