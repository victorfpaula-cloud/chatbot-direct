"use client";

import { useEffect, useRef, useState } from "react";

type Troca = { pergunta: string; mensagens: string[]; aviso?: string };
const SUGESTOES = ["Que horas vocês abrem hoje?", "Aceita vale-refeição?", "Tem estacionamento?", "Quero falar com uma pessoa"];

export function ConversaDeTeste({ origem, nome }: { origem: { conta_id: string } | { cadastro_id: string }; nome: string }) {
  const [trocas, setTrocas] = useState<Troca[]>([]);
  const [texto, setTexto] = useState("");
  const [esperando, setEsperando] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const caixa = useRef<HTMLDivElement>(null);

  useEffect(() => {
    caixa.current?.scrollTo({ top: caixa.current.scrollHeight, behavior: "smooth" });
  }, [trocas, esperando]);

  async function mandar(pergunta: string) {
    pergunta = pergunta.trim();
    if (!pergunta || esperando) return;
    setTexto("");
    setErro(null);
    setEsperando(pergunta);
    try {
      const r = await fetch("/api/base/testar", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...origem,
          mensagem: pergunta,
          historico: trocas.filter((t) => t.mensagens.length > 0).slice(-10).map((t) => ({ pergunta: t.pergunta, resposta: t.mensagens.join("\n") })),
        }),
      });
      const dados = await r.json();
      if (!r.ok) throw new Error(dados?.erro);
      setTrocas((antes) => [...antes, { pergunta, mensagens: dados.mensagens, aviso: dados.aviso }]);
    } catch (e) {
      setTexto(pergunta);
      setErro((e instanceof Error && e.message) || "Não deu para responder agora. Tente de novo.");
    } finally {
      setEsperando(null);
    }
  }

  const doCliente = "ml-auto max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-indigo-500 px-3.5 py-2 text-[15px] leading-snug text-white";
  const doBot = "mr-auto max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-bl-md bg-white/10 px-3.5 py-2 text-[15px] leading-snug text-neutral-100";

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-white/10 bg-black/30">
      <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
        <p className="min-w-0 truncate text-sm font-semibold text-neutral-100">{nome}</p>
        {trocas.length > 0 && (
          <button type="button" onClick={() => { setTrocas([]); setErro(null); }} className="shrink-0 text-xs font-medium text-neutral-400 hover:text-neutral-200">
            Começar de novo
          </button>
        )}
      </div>

      <div ref={caixa} aria-live="polite" className="flex h-[52dvh] min-h-72 flex-col gap-2 overflow-y-auto p-4">
        {trocas.length === 0 && !esperando && (
          <div className="my-auto flex flex-col items-center gap-4">
            <p className="text-center text-sm text-neutral-400">Escreva como se fosse um cliente no Direct.</p>
            <div className="flex flex-wrap justify-center gap-2">
              {SUGESTOES.map((s) => (
                <button key={s} type="button" onClick={() => mandar(s)} className="rounded-full border border-white/15 px-3.5 py-2 text-[13px] text-neutral-200 transition hover:bg-white/10">
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        {trocas.map((t, i) => (
          <div key={i} className="flex flex-col gap-2">
            <p className={doCliente}>{t.pergunta}</p>
            {t.mensagens.map((m, j) => <p key={j} className={doBot}>{m}</p>)}
            {t.aviso && <p className="mx-auto max-w-[90%] py-1 text-center text-xs text-neutral-400">{t.aviso}</p>}
          </div>
        ))}
        {esperando && (
          <>
            <p className={doCliente}>{esperando}</p>
            <p className={`${doBot} text-neutral-400`}>digitando...</p>
          </>
        )}
      </div>

      {erro && <p className="px-4 pb-2 text-sm text-red-300">{erro}</p>}
      <form onSubmit={(e) => { e.preventDefault(); mandar(texto); }} className="flex gap-2 border-t border-white/10 p-3">
        <input
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          maxLength={1000}
          aria-label="Mensagem de teste"
          placeholder="Mensagem"
          autoComplete="off"
          className="min-w-0 flex-1 rounded-full border border-white/10 bg-black/30 px-4 py-2.5 text-base text-neutral-100 placeholder:text-neutral-500 focus:border-indigo-500/50 focus:outline-none"
        />
        <button type="submit" disabled={!texto.trim() || Boolean(esperando)} className="shrink-0 rounded-full bg-indigo-500 px-5 text-sm font-semibold text-white transition disabled:opacity-40">
          Enviar
        </button>
      </form>
    </div>
  );
}
