import type { Leitura, Visual } from "@/lib/analises";
import { IrParaAba } from "./MolduraDoPainel";

function Desenho({ v }: { v: Visual }) {
  if (v.tipo === "numero") return <span className="text-[44px] font-semibold leading-none tracking-tight text-white">{v.valor.toLocaleString("pt-BR")}</span>;
  if (v.tipo === "variacao")
    return (
      <span className="flex items-center gap-1 text-3xl font-semibold leading-none tracking-tight text-white md:text-4xl">
        <svg viewBox="0 0 24 24" aria-hidden="true" className={`h-6 w-6 shrink-0 md:h-8 md:w-8 ${v.valor > 0 ? "text-emerald-400" : "rotate-90 text-amber-400"}`} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M6 18 18 6M8 6h10v10" /></svg>
        {Math.abs(v.valor)}%
      </span>
    );
  if (v.tipo === "parte")
    return (
      <span className="grid w-[76px] grid-cols-10 gap-[3px]" aria-hidden="true">
        {Array.from({ length: 100 }, (_, i) => <span key={i} className={`aspect-square rounded-full ${i < v.valor ? "bg-indigo-400" : "bg-white/10"}`} />)}
      </span>
    );
  if (v.tipo === "colunas") {
    const maior = Math.max(1, ...v.valores);
    return (
      <span className="flex h-16 w-[92px] items-end md:w-28 gap-[3px]" aria-hidden="true">
        {v.valores.map((x, i) => <span key={i} className={`min-w-0 flex-1 rounded-[2px] ${v.destaque.includes(i) ? "bg-indigo-400" : "bg-white/15"}`} style={{ height: `${Math.max(4, (x / maior) * 100)}%` }} />)}
      </span>
    );
  }
  const maior = Math.max(1, ...v.itens.map((i) => i.valor));
  return (
    <span className="flex w-full max-w-[260px] flex-col gap-1.5">
      {v.itens.map((i, k) => (
        <span key={i.nome} className="grid grid-cols-[minmax(0,5.5rem)_1fr_2.25rem] items-center gap-2 text-[13px]">
          <span className="truncate text-neutral-300">{i.nome}</span>
          <span className="h-2 rounded-full bg-white/[0.07]"><span className={`block h-2 rounded-full ${k === 0 ? "bg-indigo-400" : "bg-white/30"}`} style={{ width: `${(i.valor / maior) * 100}%` }} /></span>
          <span className="text-right font-medium tabular-nums text-white">{i.texto}</span>
        </span>
      ))}
    </span>
  );
}

/** As análises já escritas. Tocar numa delas abre a aba com os números por trás. */
export function Leituras({ leituras }: { leituras: Leitura[] }) {
  return (
    <ul className="grid gap-px overflow-hidden rounded-3xl border border-white/10 bg-white/10 md:grid-cols-2">
      {leituras.map((l, i) => (
        <li key={l.chave} className={`flex bg-[#12121d] ${i === leituras.length - 1 && leituras.length % 2 ? "md:col-span-2" : ""}`}>
          <IrParaAba aba={l.aba} className={`flex w-full p-5 text-left transition-colors hover:bg-white/[0.04] focus-visible:ring-inset sm:p-6 md:flex-col md:items-start md:gap-5 ${l.visual.tipo === "barras" ? "flex-col gap-4" : "items-center gap-5"}`}>
            <span className={`flex shrink-0 md:min-h-[76px] md:w-full md:items-end ${l.visual.tipo === "barras" ? "w-full" : "w-[92px]"}`}><Desenho v={l.visual} /></span>
            <span className="block min-w-0">
              <span className="block text-balance text-lg font-semibold leading-snug text-white">{l.titulo}</span>
              <span className="mt-1.5 block text-pretty text-[15px] leading-relaxed text-neutral-400">{l.texto}</span>
            </span>
          </IrParaAba>
        </li>
      ))}
    </ul>
  );
}
