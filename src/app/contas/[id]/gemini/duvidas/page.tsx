import { criarClienteAdmin } from "@/lib/supabase/admin";
import { buscarDuvidasAbertas } from "@/lib/duvidasDoBot";
import { CLASSE_AVISO_ERRO, CLASSE_AVISO_SALVO, CLASSE_BOTAO_SALVAR, CLASSE_CAMPO, CLASSE_CAMPO_TEXTAREA, CLASSE_ESTADO_DESLIGADO, CLASSE_RÓTULO, CLASSE_SECAO } from "../../estilosDeCampo";

export const dynamic = "force-dynamic";
const POR_TELA = 30;

const dia = (iso: string) => new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit" }).format(new Date(iso));

export default async function DuvidasPage({ params, searchParams }: { params: { id: string }; searchParams: { erro?: string; ensinado?: string } }) {
  const duvidas = await buscarDuvidasAbertas(criarClienteAdmin(), params.id);
  return (
    <>
      {searchParams.ensinado && <div className={CLASSE_AVISO_SALVO}>Aprendido. O bot já usa na próxima mensagem.</div>}
      {searchParams.erro && <div className={CLASSE_AVISO_ERRO}>{searchParams.erro}</div>}

      {duvidas.length === 0 ? (
        <div className={CLASSE_ESTADO_DESLIGADO}>
          <p className="text-sm text-neutral-400">Nenhuma dúvida em aberto. Quando o bot não souber responder um cliente, a pergunta aparece aqui.</p>
        </div>
      ) : (
        <p className="text-sm text-neutral-400">
          Perguntas de clientes dos últimos 30 dias que ele não soube responder. Escreva a resposta e ele aprende na hora.
          {duvidas.length > POR_TELA && ` Mostrando as ${POR_TELA} mais recentes de ${duvidas.length}.`}
        </p>
      )}

      {duvidas.slice(0, POR_TELA).map((d) => (
        <form key={d.ids[0]} action="/api/base" method="POST" className={CLASSE_SECAO}>
          <input type="hidden" name="account_id" value={params.id} />
          <input type="hidden" name="ids" value={d.ids.join(",")} />
          <p className="whitespace-pre-wrap break-words text-[15px] font-medium leading-snug text-neutral-100">{d.pergunta.slice(0, 400)}</p>
          <p className="mt-1 text-xs text-neutral-500">
            {dia(d.ultimaEm)}{d.ids.length > 1 && `, perguntado ${d.ids.length} vezes`}
          </p>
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
            <button name="acao" value="dispensar" className="rounded-xl px-4 py-2.5 text-sm font-medium text-neutral-400 transition hover:text-neutral-200">Tirar da lista</button>
          </div>
        </form>
      ))}
    </>
  );
}
