"use client";

import { useRouter } from "next/navigation";

export function SeletorDeConta({
  contas,
  contaSelecionadaId,
  hrefs,
  hrefTodas,
}: {
  contas: { id: string; page_name: string }[];
  contaSelecionadaId: string;
  hrefs: Record<string, string>;
  /** Só o Victor (nunca funcionário, ver PainelDeReservas.tsx) tem essa opção — mistura as
   * reservas de TODAS as contas numa visão só, com o nome do restaurante como adesivinho em cada
   * cartão (ver contaNome em reservasCompartilhado.tsx). Omitido = opção não aparece. */
  hrefTodas?: string;
}) {
  const router = useRouter();

  return (
    <select
      value={contaSelecionadaId}
      onChange={(evento) => router.push(evento.target.value === "todas" ? hrefTodas! : hrefs[evento.target.value])}
      className="w-full max-w-xs rounded-lg border border-neutral-700 bg-neutral-900 px-3 py-1.5 text-sm text-neutral-200"
    >
      {hrefTodas && <option value="todas">Todos os restaurantes</option>}
      {contas.map((conta) => (
        <option key={conta.id} value={conta.id}>
          {conta.page_name}
        </option>
      ))}
    </select>
  );
}
