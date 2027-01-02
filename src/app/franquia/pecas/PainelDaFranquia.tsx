import Link from "next/link";
import type { ReactNode } from "react";
import { ASSUNTO_DE, foraDoHorario, semResposta, taxaDeResposta, tempoMedio, type Franquia, type Painel } from "@/lib/franquia";
import { Foto } from "./Foto";
import { GraficoPrincipal, type PontoDoGrafico } from "./GraficoPrincipal";
import { MolduraDoPainel } from "./MolduraDoPainel";
import { RelogioDoDia } from "./RelogioDoDia";

const n = (v: number) => v.toLocaleString("pt-BR");
const dataCurta = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(2, 4)}`;
const conta = (v: number, um: string, varios: string) => `${n(v)} ${v === 1 ? um : varios}`;
const duracao = (s: number | null) => (s === null ? "–" : s < 60 ? `${s} s` : `${Math.floor(s / 60)} min`);
const porcento = (v: number | null) => (v === null ? "–" : `${v}%`);
const diaPorExtenso = (iso: string) => {
  const t = new Date(`${iso}T12:00:00Z`).toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
  return t.charAt(0).toUpperCase() + t.slice(1);
};

const VIDRO = "relative overflow-hidden border border-white/10 [backdrop-filter:blur(20px)_url(#vidro-cartao-contas)] [-webkit-backdrop-filter:blur(20px)_url(#vidro-cartao-contas)]";

export function Bloco({ titulo, apoio, children, className = "" }: { titulo: string; apoio?: string; children: ReactNode; className?: string }) {
  return (
    <section className={`${VIDRO} rounded-3xl flex flex-col bg-white/[0.035] p-5 sm:p-6 ${className}`}>
      <h2 className="text-balance text-xl font-semibold leading-tight text-white">{titulo}</h2>
      {apoio && <p className="mt-1.5 text-sm leading-snug text-neutral-400">{apoio}</p>}
      <div className="mt-5 flex flex-1 flex-col">{children}</div>
    </section>
  );
}

function Comparacao({ agora, antes }: { agora: number; antes: number | undefined }) {
  if (antes === undefined || antes < 5) return null;
  const v = Math.round(((agora - antes) / antes) * 100);
  return (
    <p className="shrink-0 text-right text-[13px] leading-snug text-neutral-400">
      <span className="block text-lg font-semibold text-neutral-100">{v > 0 ? "+" : ""}{v}%</span>
      sobre o período<br />anterior
    </p>
  );
}

function Anel({ valor }: { valor: number | null }) {
  const volta = 2 * Math.PI * 52;
  return (
    <svg viewBox="0 0 120 120" role="img" aria-label={`${porcento(valor)} respondidas pelo bot`} className="h-32 w-32 shrink-0 sm:h-36 sm:w-36">
      <circle cx="60" cy="60" r="52" fill="none" stroke="#fff" strokeOpacity="0.08" strokeWidth="11" />
      {valor ? <circle cx="60" cy="60" r="52" fill="none" stroke="#6366f1" strokeWidth="11" strokeLinecap="round" strokeDasharray={`${(volta * valor) / 100} ${volta}`} transform="rotate(-90 60 60)" /> : null}
      <text x="60" y="70" textAnchor="middle" fontSize="29" fontWeight="600" fill="#fff">{porcento(valor)}</text>
    </svg>
  );
}

/** A tela inteira. `acao` é o botão do canto; `admin` liga os atalhos que só o dono do sistema tem; `cabecalho={false}` quando a página já mostra o nome (dentro da conta). */
export function PainelDaFranquia({ franquia, painel, unidadeId, base, acao, admin = false, cabecalho = true }: { franquia: Franquia; painel: Painel; unidadeId?: string; base: string; acao?: ReactNode; admin?: boolean; cabecalho?: boolean }) {
  const { total, antes, porUnidade, colunas, assuntos, horas, temReserva } = painel;
  const umaSo = unidadeId ?? (franquia.unidades.length === 1 ? franquia.unidades[0].id : undefined);
  const taxa = taxaDeResposta(total);
  const pico = horas.indexOf(Math.max(...horas));
  const maiorAssunto = Math.max(1, ...assuntos.map((a) => a.total));
  const maiorUnidade = Math.max(1, ...porUnidade.map((u) => u.numeros.mensagens));
  const maiorReserva = Math.max(1, ...colunas.map((c) => c.reservas));
  const faltamDias = painel.primeiroDetalhe !== null && painel.primeiroDetalhe > painel.de;
  const emHoras = painel.periodo === "hoje";
  const ultimaHora = horas.reduce((u, v, h) => (v > 0 ? h : u), 0);
  const pontos: PontoDoGrafico[] = emHoras
    ? horas.slice(0, Math.max(2, ultimaHora + 1)).map((v, h) => ({ curto: `${h}h`, titulo: `Das ${h}h às ${h + 1}h`, recebidas: v, respondidas: null, reservas: null }))
    : colunas.map((c) => ({
        curto: c.curto,
        titulo: c.chave.length === 10 ? diaPorExtenso(c.chave) : painel.periodo === "3m" ? `Semana de ${c.rotulo}` : c.rotulo,
        recebidas: c.mensagens, respondidas: c.respondidas, reservas: temReserva ? c.reservas : null,
      }));
  const resumo = [
    { rotulo: "pessoas chamaram", valor: n(total.pessoas) },
    { rotulo: "para responder, em média", valor: duracao(tempoMedio(total)) },
    { rotulo: total.nao_soube === 1 ? "pergunta sem resposta pronta" : "perguntas sem resposta pronta", valor: n(total.nao_soube) },
  ];
  const destinos = [
    { rotulo: "Respondidas pelo bot", valor: total.respondidas_det, cor: "bg-indigo-500" },
    { rotulo: "Sem resposta automática", valor: semResposta(total), cor: "bg-amber-600" },
    { rotulo: "Marcações, fotos e áudios", valor: total.sem_texto, cor: "bg-neutral-500" },
  ];

  return (
    <>
      {cabecalho && (
        <header className="mb-6 flex items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-3 sm:gap-4">
            <div className="flex shrink-0 -space-x-4">
              {franquia.unidades.slice(0, 3).map((u) => <Foto key={u.id} url={u.foto} nome={u.nome} className="h-12 w-12 text-lg ring-4 sm:h-14 sm:w-14 sm:text-xl ring-[#0a0a14]" />)}
            </div>
            <div className="min-w-0">
              <h1 className="break-words text-[22px] font-semibold leading-tight text-white sm:text-3xl">{franquia.nome}</h1>
              <p className="mt-0.5 text-sm text-neutral-400">{franquia.unidades.length === 1 ? "1 unidade" : `${franquia.unidades.length} unidades`}</p>
            </div>
          </div>
          {acao}
        </header>
      )}

      <MolduraDoPainel unidades={franquia.unidades.map(({ id, nome, foto }) => ({ id, nome, foto }))} base={base} periodo={painel.periodo} unidadeId={unidadeId ?? ""}>
        <div className="flex flex-col gap-4 lg:gap-5">
          <section aria-label="Movimento" className={`${VIDRO} rounded-[28px] bg-gradient-to-b from-indigo-500/[0.16] to-white/[0.03] shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_30px_60px_-30px_rgba(79,70,229,0.55)]`}>
            <div className="p-5 sm:p-7">
              <GraficoPrincipal key={`${painel.periodo}${unidadeId ?? ""}`} pontos={total.mensagens > 0 ? pontos : []} total={total.mensagens} respondidas={total.respondidas}
                comparacao={<Comparacao agora={total.mensagens} antes={antes?.mensagens} />} />
              {total.mensagens === 0 && <p className="mt-2 text-neutral-300">Nenhuma mensagem neste período. Escolha um período maior para ver o movimento.</p>}
            </div>
            {total.mensagens > 0 && (
              <dl className="grid grid-cols-3 border-t border-white/10">
                {resumo.map((r, i) => (
                  <div key={r.rotulo} className={`flex flex-col-reverse justify-end px-3.5 py-4 sm:px-7 sm:py-5 ${i ? "border-l border-white/10" : ""}`}>
                    <dt className="mt-1 text-[13px] leading-snug text-neutral-400">{r.rotulo}</dt>
                    <dd className="text-2xl font-semibold text-white sm:text-3xl">{r.valor}</dd>
                  </div>
                ))}
              </dl>
            )}
          </section>

          {temReserva && (
            <section className={`${VIDRO} flex flex-col gap-5 rounded-3xl bg-emerald-400/[0.06] p-5 sm:p-6 lg:flex-row lg:items-end lg:gap-10`}>
              <div className="flex gap-8 sm:gap-12">
                <div>
                  <p className="text-4xl font-semibold text-white">{n(total.reservas)}</p>
                  <p className="mt-1 text-sm leading-snug text-neutral-300">{total.reservas === 1 ? "reserva feita" : "reservas feitas"}<br />para {conta(total.reservas_pessoas, "pessoa", "pessoas")}</p>
                </div>
                <div>
                  <p className="text-4xl font-semibold text-white">{n(total.proximas)}</p>
                  <p className="mt-1 text-sm leading-snug text-neutral-300">nos próximos 7 dias<br />para {conta(total.proximas_pessoas, "pessoa", "pessoas")}</p>
                </div>
              </div>
              {colunas.length > 1 && total.reservas > 0 && (
                <div className="min-w-0 flex-1">
                  <div role="img" aria-label="Reservas feitas ao longo do período" className="flex h-14 items-end gap-0.5">
                    {colunas.map((c) => <span key={c.chave} title={`${c.rotulo}: ${conta(c.reservas, "reserva", "reservas")}`} className={`min-w-0 flex-1 rounded-t-[3px] ${c.reservas ? "bg-emerald-500" : "bg-white/10"}`} style={{ height: c.reservas ? `${Math.max(12, (c.reservas / maiorReserva) * 100)}%` : 2 }} />)}
                  </div>
                  <div className="mt-1.5 flex justify-between text-xs text-neutral-400"><span>{colunas[0].curto}</span><span>{colunas[colunas.length - 1].curto}</span></div>
                </div>
              )}
            </section>
          )}

          {total.mensagens > 0 && (
            <div className="grid gap-4 lg:grid-cols-12 lg:gap-5">
              <Bloco className="lg:col-span-7" titulo={assuntos[0] ? `${ASSUNTO_DE[assuntos[0].chave]} é o que mais perguntam` : "O que as pessoas perguntam"} apoio="Quantas conversas tocaram em cada assunto.">
                {assuntos.length === 0 ? <p className="text-sm text-neutral-400">Ainda não deu para identificar assuntos neste período.</p> : (
                  <ul className="flex flex-1 flex-col gap-1.5">
                    {assuntos.map((a, i) => (
                      <li key={a.chave} className="relative flex min-h-11 flex-1 items-center justify-between lg:max-h-20 gap-3 overflow-hidden rounded-xl bg-white/[0.04] px-3.5">
                        <span aria-hidden="true" className={`absolute inset-y-0 left-0 rounded-r-lg ${i === 0 ? "bg-indigo-500" : "bg-indigo-500/35"}`} style={{ width: `${Math.max(3, (a.total / maiorAssunto) * 100)}%` }} />
                        <span className="relative text-[15px] text-white">{a.rotulo}</span>
                        <span className="relative text-[15px] font-semibold tabular-nums text-white">{n(a.total)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </Bloco>

              <div className="flex flex-col gap-4 lg:col-span-5 lg:gap-5">
                <Bloco titulo={`O pico é das ${pico}h às ${(pico + 1) % 24}h`} apoio="Toque numa hora para ver quantas mensagens chegaram. O fim de semana inteiro conta como fora do horário.">
                  <RelogioDoDia key={`${painel.periodo}${unidadeId ?? ""}`} horas={horas} fora={foraDoHorario(total)} />
                </Bloco>
                <Bloco titulo="Quanto o bot respondeu sozinho" apoio="Das mensagens que pediam resposta.">
                  <div className="flex items-center gap-5">
                    <Anel valor={taxa} />
                    <ul className="flex min-w-0 flex-1 flex-col gap-3">
                      {destinos.map((d) => (
                        <li key={d.rotulo} className="flex gap-2.5">
                          <span className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${d.cor}`} />
                          <span className="min-w-0 text-[13px] leading-snug text-neutral-400"><span className="block text-lg font-semibold leading-tight text-white">{n(d.valor)}</span>{d.rotulo}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </Bloco>
              </div>
            </div>
          )}

          {!unidadeId && franquia.unidades.length > 1 && (
            <section className="mt-4">
              <h2 className="text-xl font-semibold text-white">Unidade por unidade</h2>
              <ul className="mt-3 divide-y divide-white/10 border-y border-white/10">
                {porUnidade.map((u) => (
                  <li key={u.id}>
                    <Link href={`${base}?periodo=${painel.periodo}&unidade=${u.id}`} prefetch={false} className="group grid gap-4 py-5 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-300 lg:grid-cols-[minmax(0,5fr)_7fr] lg:items-center lg:gap-8">
                      <span className="flex items-center gap-3.5">
                        <Foto url={u.foto} nome={u.nome} className="h-12 w-12 text-lg" />
                        <span className="min-w-0 flex-1">
                          <span className="flex items-baseline justify-between gap-3">
                            <span className="min-w-0 break-words text-[17px] font-semibold text-white group-hover:underline">{u.nome}{!u.ativa && <span className="ml-2 text-sm font-normal text-red-300">Pausada</span>}</span>
                            <span className="shrink-0 text-sm text-neutral-300"><span className="text-[17px] font-semibold text-white">{n(u.numeros.mensagens)}</span> mensagens</span>
                          </span>
                          <span aria-hidden="true" className="mt-2 block h-2 rounded-full bg-white/[0.07]"><span className="block h-2 rounded-full bg-indigo-500" style={{ width: `${(u.numeros.mensagens / maiorUnidade) * 100}%` }} /></span>
                        </span>
                      </span>
                      <dl className={`grid gap-x-3 gap-y-3 ${temReserva ? "grid-cols-5" : "grid-cols-4"}`}>
                        {[["pessoas", n(u.numeros.pessoas)], ["respondidas", porcento(taxaDeResposta(u.numeros))], ["tempo", duracao(tempoMedio(u.numeros))], ["não soube", n(u.numeros.nao_soube)], ...(temReserva ? [["reservas", n(u.numeros.reservas)]] : [])].map(([rotulo, valor]) => (
                          <div key={rotulo} className="flex min-w-0 flex-col-reverse"><dt className="text-[11px] text-neutral-400 min-[380px]:text-xs sm:text-[13px]">{rotulo}</dt><dd className="text-lg font-semibold leading-tight text-white">{valor}</dd></div>
                        ))}
                      </dl>
                    </Link>
                    {admin && u.numeros.nao_soube > 0 && <a href={`/contas/${u.id}/gemini/duvidas`} className="-mt-2 mb-3 inline-flex min-h-11 items-center text-sm font-medium text-indigo-300 hover:underline">Ensinar o bot a responder o que faltou em {u.nome}</a>}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {umaSo && admin && total.nao_soube > 0 && <a href={`/contas/${umaSo}/gemini/duvidas`} className="inline-flex min-h-11 items-center text-sm font-medium text-indigo-300 hover:underline">Ensinar o bot a responder o que faltou</a>}

          <p className="text-[13px] leading-relaxed text-neutral-400">
            {painel.de === painel.ate ? `Números de ${dataCurta(painel.de)}, até agora.` : `Números de ${dataCurta(painel.de)} a ${dataCurta(painel.ate)}, contando hoje até agora.`}
            {(painel.periodo === "3m" || painel.periodo === "12m") && " Cada pessoa conta uma vez por mês."}
            {faltamDias && ` Assuntos, horários, tempo e porcentagens começam em ${dataCurta(painel.primeiroDetalhe!)}.`}
          </p>
        </div>
      </MolduraDoPainel>
    </>
  );
}
