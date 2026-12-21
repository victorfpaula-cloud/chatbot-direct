"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CLASSE_CAMPO, CLASSE_SECAO, CLASSE_TITULO_SECAO, CLASSE_BOTAO_SALVAR } from "../[id]/estilosDeCampo";

type Chave = { id: string; nome: string; prefixo: string; escopo: string; criada: string; uso: string };

export default function ChavesAgentes({ chaves }: { chaves: Chave[] }) {
  const router = useRouter();
  const [nome, setNome] = useState("Muse");
  const [escopo, setEscopo] = useState("total");
  const [nova, setNova] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  async function chamar(corpo: object) {
    setOcupado(true);
    setErro(null);
    try {
      const r = await fetch("/api/agentes/chaves", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) });
      const j = await r.json();
      if (!r.ok) setErro(j.erro ?? "Falhou.");
      return r.ok ? j : null;
    } finally {
      setOcupado(false);
    }
  }

  async function criar() {
    const j = await chamar({ nome, escopo });
    if (j) { setNova(j.chave); router.refresh(); }
  }
  async function revogar(c: Chave) {
    if (!confirm(`Revogar a chave "${c.nome}"? Quem usa ela perde o acesso na hora.`)) return;
    if (await chamar({ acao: "revogar", id: c.id })) router.refresh();
  }

  return (
    <section className={`${CLASSE_SECAO} mt-4`}>
      <h2 className={CLASSE_TITULO_SECAO}>Chaves e conexões</h2>

      {nova && (
        <div className="mt-3 rounded-xl border border-emerald-400/30 bg-emerald-400/10 p-3">
          <p className="text-xs text-emerald-200">Copie agora — esta chave não aparece de novo:</p>
          <code className="mt-1 block break-all text-xs text-white">{nova}</code>
          <button type="button" className="mt-2 text-xs text-emerald-300 underline" onClick={() => navigator.clipboard?.writeText(nova)}>Copiar</button>
        </div>
      )}

      {chaves.length === 0 ? (
        <p className="mt-3 text-sm text-neutral-500">Nenhuma chave ativa.</p>
      ) : (
        <ul className="mt-3 divide-y divide-white/5">
          {chaves.map((c) => (
            <li key={c.id} className="flex items-center justify-between gap-3 py-2.5">
              <div className="min-w-0 text-xs">
                <div className="truncate text-sm font-medium text-neutral-100">{c.nome} <span className="ml-1 rounded-full bg-white/10 px-2 py-0.5 text-[10px] text-neutral-300">{c.escopo}</span></div>
                <div className="text-neutral-500">{c.prefixo}… · criada {c.criada} · último uso {c.uso}</div>
              </div>
              <button type="button" disabled={ocupado} onClick={() => revogar(c)} className="shrink-0 rounded-lg border border-red-400/30 px-3 py-1.5 text-xs text-red-300 hover:bg-red-400/10">Revogar</button>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-4 grid gap-2 sm:grid-cols-[1fr_auto_auto]">
        <input value={nome} onChange={(e) => setNome(e.target.value)} maxLength={60} placeholder="Nome (ex.: Muse)" className={CLASSE_CAMPO} />
        <select value={escopo} onChange={(e) => setEscopo(e.target.value)} className={CLASSE_CAMPO}>
          <option value="total">Total (lê e altera)</option>
          <option value="leitura">Só leitura</option>
        </select>
        <button type="button" disabled={ocupado || !nome.trim()} onClick={criar} className={CLASSE_BOTAO_SALVAR}>Gerar chave</button>
      </div>
      {erro && <p className="mt-2 text-xs text-red-300">{erro}</p>}
    </section>
  );
}
