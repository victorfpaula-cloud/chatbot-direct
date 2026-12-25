"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { diaDaSemanaDe, hojeEmSaoPauloISO, NOMES_DOS_DIAS } from "@/lib/datas";
import { oQueFaltaNaReserva } from "@/lib/novaReserva";
import { outfit } from "./fonte";
import { Icone } from "./reservasCompartilhado";

const CAMINHO_MAIS = "M12 5v14M5 12h14";
const CAMINHO_X = "M18 6L6 18M6 6l12 12";
const CAMINHO_CHECK = "M20 6L9 17l-5-5";

const CLASSE_ROTULO = "flex items-baseline justify-between gap-2 text-xs text-neutral-400";
// text-base (16px): com letra menor o iPhone dá zoom na tela ao tocar no campo.
const CLASSE_CAMPO =
  "mt-1.5 h-11 w-full min-w-0 appearance-none rounded-xl border border-white/10 bg-white/[0.05] px-3 text-left text-base text-neutral-100 outline-none [color-scheme:dark] placeholder:text-neutral-600 focus:border-indigo-400/70 [&::-webkit-date-and-time-value]:text-left";
const CLASSE_BOTAO_PRINCIPAL =
  "h-12 w-full rounded-xl bg-indigo-500 text-sm font-semibold text-white disabled:opacity-60";

type Situacao =
  | { tipo: "preenchendo" }
  | { tipo: "salvando" }
  | { tipo: "erro"; mensagem: string }
  | { tipo: "aviso"; avisos: string[] }
  | { tipo: "pronto"; nome: string; resumo: string };

/**
 * Botão "+ Reserva" e o formulário dele: a equipe inclui quem ligou ou chegou no balcão, e a pessoa
 * passa a contar na lotação (ver /api/reservas/nova). Flutua no canto pra não empurrar a lista e
 * ficar à mão mesmo com muita reserva na tela.
 */
export function NovaReserva({
  contaId,
  porHorario,
  periodos,
  comecaHoje,
  hrefAtualizar,
}: {
  /** null na sessão da equipe: a casa é a dela, e o servidor já sabe qual. */
  contaId: string | null;
  /** Casa que reserva por horário livre, sem almoço/jantar. */
  porHorario: boolean;
  periodos: string[];
  /** Na tela "Hoje" o dia já vem preenchido; em "Futuras" a pessoa escolhe. */
  comecaHoje: boolean;
  hrefAtualizar: string;
}) {
  const [aberto, setAberto] = useState(false);
  const [situacao, setSituacao] = useState<Situacao>({ tipo: "preenchendo" });
  const [dia, setDia] = useState("");
  const chave = useRef<string | undefined>(undefined);
  const janela = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (aberto) janela.current?.focus();
  }, [aberto]);

  function abrir() {
    chave.current = crypto.randomUUID?.();
    setDia(comecaHoje ? hojeEmSaoPauloISO() : "");
    setSituacao({ tipo: "preenchendo" });
    setAberto(true);
  }

  function fechar() {
    if (situacao.tipo === "salvando") return;
    setAberto(false);
    if (situacao.tipo === "pronto") window.location.assign(hrefAtualizar);
  }

  async function salvar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const campos = new FormData(evento.currentTarget);
    const campo = (nome: string) => String(campos.get(nome) ?? "").trim();
    const reserva = {
      data: campo("data"),
      periodo: campo("periodo"),
      pessoas: Number(campo("pessoas")),
      nome: campo("nome"),
      whatsapp: campo("whatsapp"),
    };
    const falta = oQueFaltaNaReserva(reserva, { hoje: hojeEmSaoPauloISO(), porHorario, periodos });
    if (falta) return setSituacao({ tipo: "erro", mensagem: falta });

    const avisosVistos = situacao.tipo === "aviso" ? situacao.avisos : [];
    setSituacao({ tipo: "salvando" });
    try {
      const resposta = await fetch("/api/reservas/nova", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...reserva, conta: contaId, chave: chave.current, avisosVistos }),
      });
      // Sessão vencida: o middleware manda pra tela de login, que não é JSON.
      if (resposta.redirected) return setSituacao({ tipo: "erro", mensagem: "Sua sessão expirou. Entre de novo pra incluir." });
      const retorno = await resposta.json();
      if (retorno.ok) setSituacao({ tipo: "pronto", nome: reserva.nome, resumo: retorno.resumo });
      else if (retorno.avisos) setSituacao({ tipo: "aviso", avisos: retorno.avisos });
      else setSituacao({ tipo: "erro", mensagem: retorno.mensagem });
    } catch {
      setSituacao({ tipo: "erro", mensagem: "Não deu pra salvar. Confira a internet e tente de novo." });
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={abrir}
        aria-label="Incluir reserva"
        className="fixed bottom-[calc(1.25rem+env(safe-area-inset-bottom))] right-4 z-30 flex h-12 items-center gap-2 rounded-full border border-white/20 bg-indigo-600/70 pl-4 pr-5 text-sm font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.25),0_12px_28px_-8px_rgba(0,0,0,0.7)] backdrop-blur-xl hover:bg-indigo-500/80 sm:right-6 [body:has(#instalar-app)_&]:bottom-28"
      >
        <Icone path={CAMINHO_MAIS} />
        Reserva
      </button>

      {aberto &&
        createPortal(
          <div
            ref={janela}
            role="dialog"
            aria-modal="true"
            aria-label="Nova reserva"
            tabIndex={-1}
            onKeyDown={(evento) => evento.key === "Escape" && fechar()}
            className={`${outfit.className} fixed inset-0 z-50 overflow-y-auto overscroll-contain bg-black/70 outline-none backdrop-blur-sm`}
          >
            {/* No celular fica no alto da tela: o teclado cobre a metade de baixo. */}
            <div className="flex min-h-full items-start justify-center px-4 pb-6 pt-10 sm:items-center">
              <div className="w-full max-w-sm rounded-3xl border border-white/10 bg-[#0c0c10] p-5 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.9)]">
                {situacao.tipo === "pronto" ? (
                  <div className="text-center" role="status">
                    <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-indigo-500/25 bg-indigo-500/10 text-indigo-400">
                      <Icone path={CAMINHO_CHECK} className="h-5 w-5" />
                    </div>
                    <p className="mt-4 text-lg font-semibold text-neutral-100">Reserva anotada</p>
                    <p className="mt-1 break-words text-sm text-neutral-300">{situacao.nome}</p>
                    <p className="text-sm text-neutral-400">{situacao.resumo}</p>
                    <button type="button" onClick={fechar} className={`mt-5 ${CLASSE_BOTAO_PRINCIPAL}`}>
                      Fechar
                    </button>
                  </div>
                ) : (
                  <form
                    onSubmit={salvar}
                    // Mudou alguma coisa: o erro ou o aviso de antes não vale mais.
                    onChange={() => situacao.tipo !== "salvando" && setSituacao({ tipo: "preenchendo" })}
                    noValidate
                    className="flex flex-col gap-4"
                  >
                    <div className="flex items-center justify-between">
                      <h2 className="text-lg font-semibold text-neutral-100">Nova reserva</h2>
                      <button
                        type="button"
                        onClick={fechar}
                        aria-label="Fechar"
                        className="-mr-2 flex h-10 w-10 items-center justify-center rounded-full text-neutral-400 hover:bg-white/10 hover:text-neutral-100"
                      >
                        <Icone path={CAMINHO_X} />
                      </button>
                    </div>

                    <label>
                      <span className={CLASSE_ROTULO}>
                        Dia
                        {dia && <span className="text-neutral-300">{NOMES_DOS_DIAS[diaDaSemanaDe(dia)]}</span>}
                      </span>
                      <input
                        type="date"
                        name="data"
                        value={dia}
                        min={hojeEmSaoPauloISO()}
                        onChange={(evento) => setDia(evento.target.value)}
                        className={CLASSE_CAMPO}
                      />
                    </label>

                    <div className="flex gap-3">
                      {porHorario ? (
                        <label className="min-w-0 flex-1">
                          <span className={CLASSE_ROTULO}>Horário</span>
                          <input type="time" name="periodo" className={CLASSE_CAMPO} />
                        </label>
                      ) : periodos.length > 1 ? (
                        <div role="radiogroup" aria-label="Período" className="min-w-0 flex-1">
                          <span className={CLASSE_ROTULO}>Período</span>
                          <div className="mt-1.5 grid h-11 grid-cols-2 gap-1 rounded-xl border border-white/10 bg-white/[0.05] p-1">
                            {periodos.map((periodo) => (
                              <label key={periodo} className="relative cursor-pointer">
                                <input type="radio" name="periodo" value={periodo} className="peer sr-only" />
                                <span className="flex h-full items-center justify-center rounded-lg text-sm font-medium text-neutral-400 peer-checked:bg-indigo-500 peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-indigo-300">
                                  {periodo === "almoco" ? "Almoço" : "Jantar"}
                                </span>
                              </label>
                            ))}
                          </div>
                        </div>
                      ) : (
                        <input type="hidden" name="periodo" value={periodos[0]} />
                      )}
                      <label className={porHorario || periodos.length > 1 ? "w-24 shrink-0" : "flex-1"}>
                        <span className={CLASSE_ROTULO}>Pessoas</span>
                        <input type="number" name="pessoas" inputMode="numeric" min={1} className={CLASSE_CAMPO} />
                      </label>
                    </div>

                    <label>
                      <span className={CLASSE_ROTULO}>Nome</span>
                      <input type="text" name="nome" maxLength={100} autoCapitalize="words" autoComplete="off" className={CLASSE_CAMPO} />
                    </label>

                    <label>
                      <span className={CLASSE_ROTULO}>
                        WhatsApp <span className="text-neutral-500">se tiver</span>
                      </span>
                      <input type="tel" name="whatsapp" maxLength={30} autoComplete="off" className={CLASSE_CAMPO} />
                    </label>

                    <div aria-live="polite">
                      {situacao.tipo === "erro" && <p className="text-sm text-red-300">{situacao.mensagem}</p>}
                      {situacao.tipo === "aviso" && (
                        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-sm text-amber-200">
                          {situacao.avisos.map((aviso) => (
                            <p key={aviso}>{aviso}</p>
                          ))}
                        </div>
                      )}
                    </div>

                    <button type="submit" disabled={situacao.tipo === "salvando"} className={CLASSE_BOTAO_PRINCIPAL}>
                      {situacao.tipo === "salvando" ? "Salvando…" : situacao.tipo === "aviso" ? "Incluir mesmo assim" : "Incluir reserva"}
                    </button>
                  </form>
                )}
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
