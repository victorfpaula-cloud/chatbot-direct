import { criarClienteAdmin } from "@/lib/supabase/admin";
import { CAMPOS_DA_BASE, type Cliente } from "@/lib/baseDoBot";
import { clientesDasPerguntas, linkDasDuvidas, situacaoDasDuvidas } from "@/lib/duvidasDoDono";
import { BotaoCopiar } from "@/app/contas/BotaoCopiar";
import { BotaoDeEnvio } from "@/app/contas/BotaoDeEnvio";
import {
  CLASSE_AJUDA, CLASSE_AVISO_ERRO, CLASSE_AVISO_SALVO, CLASSE_BOTAO_SALVAR, CLASSE_CAMPO, CLASSE_CAMPO_TEXTAREA, CLASSE_CHECKBOX, CLASSE_ESTADO_DESLIGADO,
  CLASSE_RÓTULO, CLASSE_SECAO, CLASSE_TITULO_SECAO,
} from "../../estilosDeCampo";

export const dynamic = "force-dynamic";
const POR_TELA = 30;
const CLASSE_BOTAO_DISCRETO = "rounded-xl px-3 py-2 text-sm font-medium text-neutral-400 transition hover:text-neutral-200";
const CLASSE_BOTAO_CHEIO = "rounded-xl bg-indigo-500 px-5 py-3 text-sm font-semibold text-white transition hover:bg-indigo-400";

const dia = (iso: string) => new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit" }).format(new Date(iso));
const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/** Quem perguntou. O @ abre o perfil no Instagram. */
function Clientes({ clientes }: { clientes: Cliente[] | undefined }) {
  if (!clientes?.length) return null;
  return (
    <p className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[13px]">
      {clientes.map((c) =>
        c.username ? (
          <a
            key={c.username}
            href={`https://www.instagram.com/${encodeURIComponent(c.username)}/`}
            target="_blank"
            rel="noopener noreferrer"
            className="break-all py-0.5 text-indigo-300 underline-offset-2 hover:underline"
          >
            @{c.username}
          </a>
        ) : (
          <span key={c.nome} className="py-0.5 text-neutral-400">{c.nome}</span>
        )
      )}
    </p>
  );
}

export default async function DuvidasPage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams: { erro?: string; ensinado?: string; preparadas?: string };
}) {
  const admin = criarClienteAdmin();
  const { abertas, esperando, paraAprovar, token } = await situacaoDasDuvidas(admin, params.id);
  // Se a busca dos nomes falhar, a tela abre sem eles.
  const clientes = await clientesDasPerguntas(admin, params.id, [...esperando, ...paraAprovar]).catch(() => new Map<string, Cliente[]>());
  const semRevisao = paraAprovar.some((p) => !p.revisao);

  return (
    <>
      {searchParams.ensinado && <div className={CLASSE_AVISO_SALVO}>Aprendido. O bot já usa na próxima mensagem.</div>}
      {searchParams.preparadas && <div className={CLASSE_AVISO_SALVO}>Perguntas prontas. Confira a lista e mande o link para o dono.</div>}
      {searchParams.erro && <div className={CLASSE_AVISO_ERRO}>{searchParams.erro}</div>}

      {paraAprovar.length > 0 && (
        <form action="/api/base" method="POST" className={CLASSE_SECAO}>
          <input type="hidden" name="account_id" value={params.id} />
          {/* Enter aciona o primeiro botão do formulário: desligado, não descarta nada sem querer. */}
          <button type="submit" disabled hidden />
          <h3 className={CLASSE_TITULO_SECAO}>O dono respondeu</h3>
          <p className="mt-1 text-[13px] leading-snug text-neutral-400">O texto já vem revisado e no campo certo. Ajuste se quiser, desmarque o que não for usar e aprove.</p>

          <div className="mt-2 divide-y divide-white/10">
            {paraAprovar.map((p) => {
              const r = p.revisao;
              return (
                <div key={p.id} className="py-4">
                  <input type="hidden" name="resposta_id" value={p.id} />
                  <label className="flex items-start gap-2.5 text-[15px] font-medium leading-snug text-neutral-100">
                    <input type="checkbox" name={`usar_${p.id}`} defaultChecked={Boolean(r && !r.alerta)} className={`${CLASSE_CHECKBOX} mt-0.5 shrink-0`} />
                    {p.pergunta}
                  </label>
                  <Clientes clientes={clientes.get(p.id)} />
                  <p className="mt-2 whitespace-pre-wrap break-words border-l-2 border-white/10 pl-3 text-sm text-neutral-400">{p.resposta}</p>
                  {(r?.alerta || !r) && (
                    <p className="mt-2 text-sm text-amber-300">{r?.alerta ?? "Ainda sem revisão. O texto abaixo está como o dono escreveu."}</p>
                  )}
                  <label className={`${CLASSE_RÓTULO} mt-3 block`}>
                    Como vai para o bot
                    <textarea name={`texto_${p.id}`} rows={2} maxLength={2000} defaultValue={r?.texto ?? p.resposta ?? ""} className={CLASSE_CAMPO_TEXTAREA} />
                  </label>
                  <label className={`${CLASSE_RÓTULO} mt-3 block`}>
                    Campo da base
                    <select name={`campo_${p.id}`} defaultValue={r?.campo ?? "duvidas"} className={CLASSE_CAMPO}>
                      {CAMPOS_DA_BASE.map((c) => <option key={c.chave} value={c.chave}>{c.titulo}</option>)}
                    </select>
                  </label>
                  {r?.sai && (
                    <label className="mt-3 flex items-start gap-2.5 text-[13px] leading-snug text-neutral-300">
                      <input type="checkbox" name={`tirar_${p.id}`} defaultChecked className={`${CLASSE_CHECKBOX} mt-0.5 shrink-0`} />
                      <span className="min-w-0 break-words">Tirar da base o que ficou velho: <span className="text-neutral-400 line-through">{r.sai}</span></span>
                    </label>
                  )}
                  <button name="descartar" value={p.id} className={`${CLASSE_BOTAO_DISCRETO} -ml-3 mt-1`}>Descartar resposta</button>
                </div>
              );
            })}
          </div>
          <div className="flex flex-col gap-2 sm:flex-row">
            <button name="acao" value="aprovar_respostas" className={CLASSE_BOTAO_CHEIO}>Aprovar marcadas</button>
            {semRevisao && <BotaoDeEnvio name="acao" value="revisar_respostas" rotulo="Revisar de novo" enviando="Revisando..." className={`${CLASSE_BOTAO_SALVAR} !mt-0`} />}
          </div>
        </form>
      )}

      {(esperando.length > 0 || abertas.length > 0) && (
        <form action="/api/base" method="POST" className={CLASSE_SECAO}>
          <input type="hidden" name="account_id" value={params.id} />
          <h3 className={CLASSE_TITULO_SECAO}>Mandar para o dono responder</h3>
          {esperando.length === 0 ? (
            <p className="mt-1 text-[13px] leading-snug text-neutral-400">
              Eu junto as perguntas repetidas, tiro dados de cliente e deixo só o que o dono sabe responder. Você confere antes de mandar.
            </p>
          ) : (
            <>
              <p className="mt-1 text-[13px] leading-snug text-neutral-400">{plural(esperando.length, "pergunta esperando", "perguntas esperando")} o dono. Tire o que não quiser que ele veja. O dono não vê quem perguntou.</p>
              <ul className="mt-2 divide-y divide-white/10">
                {esperando.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-3 py-1.5">
                    <div className="min-w-0 break-words text-sm text-neutral-200">
                      {p.pergunta}
                      {p.atendimento_ids.length > 1 && <span className="text-neutral-500"> ({p.atendimento_ids.length} vezes)</span>}
                      <Clientes clientes={clientes.get(p.id)} />
                    </div>
                    <button name="descartar" value={p.id} aria-label={`Tirar: ${p.pergunta}`} className={`${CLASSE_BOTAO_DISCRETO} shrink-0`}>Tirar</button>
                  </li>
                ))}
              </ul>
              {token ? (
                <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
                  <code className="min-w-0 flex-1 break-all rounded-lg bg-black/30 px-3 py-2 text-xs text-indigo-200">{linkDasDuvidas(token)}</code>
                  <BotaoCopiar texto={linkDasDuvidas(token)} rotulo="Copiar link" />
                </div>
              ) : (
                <button name="acao" value="renovar_link" className={CLASSE_BOTAO_SALVAR}>Link venceu, criar outro</button>
              )}
              <p className={CLASSE_AJUDA}>É sempre o mesmo link: pergunta nova que você juntar aparece nele.</p>
            </>
          )}
          {abertas.length > 0 && (
            <BotaoDeEnvio
              name="acao"
              value="preparar_perguntas"
              rotulo={esperando.length > 0 ? "Juntar perguntas novas" : "Preparar perguntas"}
              enviando="Preparando, leva alguns segundos..."
              className={`${CLASSE_BOTAO_SALVAR} mt-3`}
            />
          )}
        </form>
      )}

      {abertas.length === 0 ? (
        esperando.length + paraAprovar.length === 0 && (
          <div className={CLASSE_ESTADO_DESLIGADO}>
            <p className="text-sm text-neutral-400">Nenhuma dúvida em aberto. Quando o bot não souber responder um cliente, a pergunta aparece aqui.</p>
          </div>
        )
      ) : (
        <div className="mt-2">
          <h3 className={CLASSE_TITULO_SECAO}>Ou responda você</h3>
          <p className="mt-1 text-[13px] leading-snug text-neutral-400">
            {plural(abertas.length, "mensagem", "mensagens")} dos últimos 30 dias que ele não soube responder.
            {abertas.length > POR_TELA && ` Mostrando as ${POR_TELA} mais recentes.`}
          </p>
        </div>
      )}

      {abertas.slice(0, POR_TELA).map((d) => (
        <form key={d.ids[0]} action="/api/base" method="POST" className={CLASSE_SECAO}>
          <input type="hidden" name="account_id" value={params.id} />
          <input type="hidden" name="ids" value={d.ids.join(",")} />
          <p className="whitespace-pre-wrap break-words text-[15px] font-medium leading-snug text-neutral-100">{d.pergunta.slice(0, 400)}</p>
          <p className="mt-1 text-xs text-neutral-500">
            {dia(d.ultimaEm)}{d.ids.length > 1 && `, perguntado ${d.ids.length} vezes`}
          </p>
          <Clientes clientes={d.clientes} />
          <p className="mt-3 line-clamp-3 border-l-2 border-white/10 pl-3 text-sm text-neutral-400">{d.resposta}</p>
          <label className={`${CLASSE_RÓTULO} mt-4 block`}>
            Pergunta, sem dados do cliente
            <input name="pergunta" defaultValue={d.pergunta.replace(/\s+/g, " ").slice(0, 300)} maxLength={500} className={CLASSE_CAMPO} />
          </label>
          <label className={`${CLASSE_RÓTULO} mt-3 block`}>
            Resposta certa
            <textarea name="resposta" rows={2} maxLength={2000} className={CLASSE_CAMPO_TEXTAREA} />
          </label>
          <div className="mt-3 flex gap-3">
            <button name="acao" value="ensinar" className={`${CLASSE_BOTAO_SALVAR} !mt-0`}>Ensinar</button>
            <button name="acao" value="dispensar" className={CLASSE_BOTAO_DISCRETO}>Tirar da lista</button>
          </div>
        </form>
      ))}
    </>
  );
}
