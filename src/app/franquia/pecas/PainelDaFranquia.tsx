import Link from "next/link";
import type { ReactNode } from "react";
import { CLASSE_SECAO } from "@/app/contas/[id]/estilosDeCampo";
import { AvatarConta } from "@/app/contas/AvatarConta";
import { PERIODOS, semResposta, foraDoHorario, resumirPainel, taxaDeResposta, tempoMedio, type Franquia, type Numeros, type Painel } from "@/lib/franquia";
import { Colunas } from "./Colunas";
import { SeletorDeUnidade } from "./SeletorDeUnidade";

const n = (v: number) => v.toLocaleString("pt-BR");
const dataCurta = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}${iso.slice(0, 4) === new Date().toISOString().slice(0, 4) ? "" : `/${iso.slice(2, 4)}`}`;
const conta = (v: number, um: string, varios: string) => `${n(v)} ${v === 1 ? um : varios}`;
const duracao = (s: number | null) => (s === null ? "–" : s < 60 ? `${s} s` : `${Math.floor(s / 60)} min`);
const porcento = (v: number | null) => (v === null ? "–" : `${v}%`);

function Secao({ titulo, descricao, children, className = "" }: { titulo: string; descricao?: string; children: ReactNode; className?: string }) {
  return (
    <section className={`${CLASSE_SECAO} !p-4 sm:!p-5 ${className}`}>
      <h2 className="text-base font-semibold text-neutral-50">{titulo}</h2>
      {descricao && <p className="mt-1 text-[13px] leading-snug text-neutral-400">{descricao}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

function Variacao({ agora, antes }: { agora: number; antes: number | undefined }) {
  if (antes === undefined || antes < 5) return null;
  const v = Math.round(((agora - antes) / antes) * 100);
  return <p className="mt-1 text-xs text-neutral-400">{v === 0 ? "Igual ao período anterior" : `${v > 0 ? "▲" : "▼"} ${Math.abs(v)}% que no período anterior`}</p>;
}

function Numero({ rotulo, valor, detalhe, children }: { rotulo: string; valor: string; detalhe?: string; children?: ReactNode }) {
  return (
    <div className={`${CLASSE_SECAO} !p-4`}>
      <p className="text-[13px] text-neutral-400">{rotulo}</p>
      <p className="mt-1 text-[26px] font-bold leading-tight text-neutral-50">{valor}</p>
      {detalhe && <p className="mt-0.5 text-xs leading-snug text-neutral-400">{detalhe}</p>}
      {children}
    </div>
  );
}

const classeDoFiltro = (ativo: boolean) =>
  `whitespace-nowrap rounded-xl border py-2 font-medium transition ${ativo ? "border-indigo-500 bg-indigo-500 text-white" : "border-white/10 bg-white/[0.04] text-neutral-300 hover:bg-white/10"}`;

function Destino({ total }: { total: Numeros }) {
  const partes = [
    { rotulo: "Respondidas pelo bot", valor: total.respondidas_det, cor: "bg-[#6366f1]" },
    { rotulo: "Sem resposta automática", valor: semResposta(total), cor: "bg-[#b45309]" },
    { rotulo: "Marcações, fotos e áudios", valor: total.sem_texto, cor: "bg-neutral-600" },
  ];
  return (
    <>
      <div className="flex h-5 gap-0.5 overflow-hidden rounded" aria-hidden="true">
        {partes.filter((p) => p.valor > 0).map((p) => <span key={p.rotulo} className={p.cor} style={{ flexGrow: p.valor, flexBasis: 0 }} />)}
      </div>
      <ul className="mt-4 flex flex-col gap-2.5 text-sm">
        {partes.map((p) => (
          <li key={p.rotulo} className="flex items-center gap-2.5 text-neutral-300">
            <span className={`h-3 w-3 shrink-0 rounded-sm ${p.cor}`} />
            <span className="flex-1">{p.rotulo}</span>
            <span className="font-semibold tabular-nums text-neutral-50">{n(p.valor)}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

/** O painel inteiro. `base` é o endereço da tela; `admin` liga os atalhos que só o dono do sistema tem. */
export function PainelDaFranquia({ franquia, painel, unidadeId, base, admin = false }: { franquia: Franquia; painel: Painel; unidadeId?: string; base: string; admin?: boolean }) {
  const { total, antes, porUnidade, colunas, assuntos, horas } = painel;
  const unica = franquia.unidades.length === 1;
  const link = (periodo: string, unidade?: string) => `${base}?periodo=${periodo}${unidade ? `&unidade=${unidade}` : ""}`;
  const pico = horas.indexOf(Math.max(...horas));
  const maiorAssunto = Math.max(1, ...assuntos.map((a) => a.total));
  const faltamDias = painel.primeiroDetalhe !== null && painel.primeiroDetalhe > painel.de;
  const itens = colunas.map((c) => ({
    curto: c.curto,
    titulo: c.rotulo,
    detalhe: `${conta(c.mensagens, "recebida", "recebidas")}, ${conta(c.respondidas, "respondida", "respondidas")}${painel.temReserva ? `, ${conta(c.reservas, "reserva", "reservas")}` : ""}`,
    total: c.mensagens,
    parte: c.respondidas,
  }));

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-2.5">
        <nav aria-label="Período" className="grid grid-cols-5 gap-1.5 text-center sm:flex sm:gap-2">
          {PERIODOS.map((p) => (
            <Link key={p.chave} href={link(p.chave, unidadeId)} scroll={false} prefetch={false} aria-current={p.chave === painel.periodo ? "true" : undefined} className={`${classeDoFiltro(p.chave === painel.periodo)} text-[13px] sm:px-3.5 sm:text-sm`}>{p.rotulo}</Link>
          ))}
        </nav>
        {!unica && (franquia.unidades.length > 6 ? (
          <SeletorDeUnidade key={unidadeId ?? ""} unidades={franquia.unidades} atual={unidadeId ?? ""} base={base} periodo={painel.periodo} />
        ) : (
          <nav aria-label="Unidade" className="flex flex-wrap gap-2">
            <Link href={link(painel.periodo)} scroll={false} prefetch={false} aria-current={!unidadeId ? "true" : undefined} className={`${classeDoFiltro(!unidadeId)} px-3.5 text-sm`}>Todas</Link>
            {franquia.unidades.map((u) => (
              <Link key={u.id} href={link(painel.periodo, u.id)} scroll={false} prefetch={false} aria-current={u.id === unidadeId ? "true" : undefined} className={`${classeDoFiltro(u.id === unidadeId)} px-3.5 text-sm`}>{u.nome}</Link>
            ))}
          </nav>
        ))}
      </div>

      <p className="max-w-prose text-pretty py-1 text-[17px] leading-relaxed text-neutral-100">{resumirPainel(painel)}</p>

      <div className={`grid grid-cols-2 gap-3 ${painel.temReserva ? "lg:grid-cols-4" : "lg:grid-cols-3"}`}>
        <Numero rotulo="Mensagens recebidas" valor={n(total.mensagens)}><Variacao agora={total.mensagens} antes={antes?.mensagens} /></Numero>
        <Numero rotulo="Pessoas que chamaram" valor={n(total.pessoas)} detalhe={painel.periodo === "3m" || painel.periodo === "12m" ? "Cada uma conta uma vez por mês" : undefined} />
        <Numero rotulo="Respondidas pelo bot" valor={porcento(taxaDeResposta(total))} detalhe="das mensagens que pediam resposta" />
        <Numero rotulo="Tempo de resposta" valor={duracao(tempoMedio(total))} detalhe="em média" />
        <Numero rotulo="Fora do horário" valor={porcento(foraDoHorario(total))} detalhe="das respostas: noite, cedo e fim de semana" />
        <Numero rotulo="Não soube responder" valor={n(total.nao_soube)} detalhe={total.nao_soube === 1 ? "pergunta para ensinar ao bot" : "perguntas para ensinar ao bot"} />
        {painel.temReserva && <Numero rotulo="Reservas feitas" valor={n(total.reservas)} detalhe={`para ${conta(total.reservas_pessoas, "pessoa", "pessoas")}`}><Variacao agora={total.reservas} antes={antes?.reservas} /></Numero>}
        {painel.temReserva && <Numero rotulo="Próximos 7 dias" valor={n(total.proximas)} detalhe={`${total.proximas === 1 ? "reserva marcada" : "reservas marcadas"}, ${conta(total.proximas_pessoas, "pessoa", "pessoas")}`} />}
      </div>

      {total.mensagens > 0 && (
        <>
          {colunas.length > 1 && (
            <Secao titulo={painel.periodo === "12m" ? "Mensagens por mês" : painel.periodo === "3m" ? "Mensagens por semana" : "Mensagens por dia"}>
              <Colunas key={`${painel.periodo}${unidadeId ?? ""}`} itens={itens} descricao="Mensagens recebidas e respondidas" inicial={itens.length - 1} />
              <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1.5 text-[13px] text-neutral-300">
                <span className="flex items-center gap-2"><span className="h-3 w-3 rounded-sm bg-indigo-500" />Respondidas pelo bot</span>
                <span className="flex items-center gap-2"><span className="h-3 w-3 rounded-sm bg-neutral-600" />Outras recebidas</span>
              </div>
            </Secao>
          )}

          <div className="grid gap-4 lg:grid-cols-2">
            <Secao titulo="O que as pessoas mais perguntam" descricao="Conversas em que o assunto apareceu. A mesma conversa pode ter mais de um.">
              {assuntos.length === 0 ? <p className="text-sm text-neutral-400">Ainda não deu para identificar assuntos neste período.</p> : (
                <ul className="flex flex-col gap-3">
                  {assuntos.map((a) => (
                    <li key={a.chave}>
                      <div className="flex justify-between gap-3 text-sm"><span className="text-neutral-200">{a.rotulo}</span><span className="font-semibold tabular-nums text-neutral-50">{n(a.total)}</span></div>
                      <div className="mt-1.5 h-2 rounded bg-white/[0.06]"><div className="h-2 rounded bg-indigo-500" style={{ width: `${Math.max(2, (a.total / maiorAssunto) * 100)}%` }} /></div>
                    </li>
                  ))}
                </ul>
              )}
            </Secao>

            <div className="flex flex-col gap-4">
              <Secao titulo="Como cada mensagem foi atendida" descricao="Sem resposta automática é, por exemplo, quando a equipe já estava na conversa. Marcação em story quase nunca pede resposta.">
                <Destino total={total} />
              </Secao>
              <Secao titulo="Horários de mais movimento" descricao={`O pico é entre ${pico}h e ${pico + 1}h.`}>
                <Colunas key={`h${painel.periodo}${unidadeId ?? ""}`} altura={96} inicial={pico} descricao="Mensagens recebidas por hora do dia"
                  itens={horas.map((v, h) => ({ curto: `${h}h`, titulo: `${h}h às ${h + 1}h`, detalhe: conta(v, "mensagem", "mensagens"), total: v }))} />
              </Secao>
            </div>
          </div>
        </>
      )}

      {!unidadeId && !unica && (
        <Secao titulo="Unidade por unidade" descricao="Da que mais recebe mensagens para a que menos recebe. Toque para ver só ela.">
          <ul className="grid gap-3 md:grid-cols-2">
            {porUnidade.map((u) => (
              <li key={u.id}>
                <Link href={link(painel.periodo, u.id)} prefetch={false} className="block rounded-xl border border-white/10 bg-white/[0.03] p-4 transition hover:border-white/25">
                  <span className="flex items-center gap-3">
                    <AvatarConta fotoUrl={u.foto} letra={u.nome.charAt(0).toUpperCase()} corDeFundo="bg-indigo-950 text-indigo-200" corDoAnel="ring-neutral-700" />
                    <span className="min-w-0 flex-1">
                      <span className="block break-words font-semibold text-neutral-50">{u.nome}</span>
                      {u.username && <span className="block truncate text-[13px] text-neutral-500">@{u.username}</span>}
                    </span>
                    {!u.ativa && <span className="rounded-full bg-red-950 px-2.5 py-1 text-xs text-red-300">Pausada</span>}
                  </span>
                  <dl className="mt-4 grid grid-cols-3 gap-x-3 gap-y-3.5">
                    {[
                      ["Mensagens", n(u.numeros.mensagens)],
                      ["Pessoas", n(u.numeros.pessoas)],
                      ["Respondidas", porcento(taxaDeResposta(u.numeros))],
                      ["Resposta em", duracao(tempoMedio(u.numeros))],
                      ["Não soube", n(u.numeros.nao_soube)],
                      ...(painel.temReserva ? [["Reservas", n(u.numeros.reservas)]] : []),
                    ].map(([rotulo, valor]) => (
                      <div key={rotulo} className="flex flex-col-reverse">
                        <dt className="text-xs text-neutral-400">{rotulo}</dt>
                        <dd className="text-lg font-semibold leading-tight text-neutral-50">{valor}</dd>
                      </div>
                    ))}
                  </dl>
                </Link>
                {admin && u.numeros.nao_soube > 0 && (
                  <a href={`/contas/${u.id}/gemini/duvidas`} className="mt-2 inline-block px-1 py-1 text-sm text-indigo-300 hover:underline">Ensinar o que faltou</a>
                )}
              </li>
            ))}
          </ul>
        </Secao>
      )}

      <p className="text-[13px] leading-relaxed text-neutral-500">
        Números de {painel.de === painel.ate ? dataCurta(painel.de) : `${dataCurta(painel.de)} a ${dataCurta(painel.ate)}`}, com o dia de hoje até agora.
        {faltamDias && ` Assuntos, horários, tempo de resposta e porcentagens começam em ${dataCurta(painel.primeiroDetalhe!)}.`}
      </p>
    </div>
  );
}
