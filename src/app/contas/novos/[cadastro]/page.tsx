import Link from "next/link";
import { notFound } from "next/navigation";
import { criarClienteAdmin } from "@/lib/supabase/admin";
import { limparFicha } from "@/lib/baseDoBot";
import { COLUNAS_DO_CADASTRO, linkDoCadastro, type Cadastro } from "@/lib/cadastros";
import { CLASSE_AJUDA, CLASSE_AVISO_ERRO, CLASSE_AVISO_SALVO, CLASSE_BOTAO_SALVAR, CLASSE_CAMPO, CLASSE_SECAO, CLASSE_TITULO_SECAO } from "../../[id]/estilosDeCampo";
import { BotaoCopiar } from "../../BotaoCopiar";
import { CamposDaBase } from "../../CamposDaBase";
import { ConversaDeTeste } from "../../ConversaDeTeste";

export const dynamic = "force-dynamic";

export default async function CadastroPage({ params, searchParams }: { params: { cadastro: string }; searchParams: { erro?: string; salvo?: string } }) {
  const admin = criarClienteAdmin();
  const [{ data }, { data: contas }] = await Promise.all([
    admin.from("chatbot_cadastros").select(COLUNAS_DO_CADASTRO).eq("id", params.cadastro).maybeSingle(),
    admin.from("chatbot_accounts").select("id, page_name, instagram_username").eq("shoppinghub", false).order("page_name"),
  ]);
  if (!data) notFound();
  const c = data as Cadastro;
  const ficha = limparFicha(c.ficha);
  const vencido = new Date(c.expira_em).getTime() < Date.now();

  return (
    <main className="mx-auto max-w-4xl px-3 py-6 sm:px-6 sm:py-10">
      <Link href="/contas/novos" className="text-sm text-neutral-400 hover:text-neutral-300">&larr; Novo cliente</Link>
      <h1 className="mt-4 text-2xl font-semibold text-neutral-50">{c.nome}</h1>
      {searchParams.salvo && <div className={CLASSE_AVISO_SALVO}>Salvo.</div>}
      {searchParams.erro && <div className={CLASSE_AVISO_ERRO}>{searchParams.erro}</div>}

      <div className="mt-5 flex flex-col gap-4">
        {!c.aplicado_em && (
          <section className={CLASSE_SECAO}>
            <h2 className={CLASSE_TITULO_SECAO}>Link para o dono preencher</h2>
            {vencido ? (
              <p className="mt-2 text-sm text-neutral-400">Este link venceu. Crie outro cadastro para mandar de novo.</p>
            ) : (
              <>
                <p className={CLASSE_AJUDA}>Vale por 30 dias e fecha quando as informações vão para a conta.</p>
                <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
                  <code className="min-w-0 flex-1 break-all rounded-lg bg-black/30 px-3 py-2 text-xs text-indigo-200">{linkDoCadastro(c.token)}</code>
                  <BotaoCopiar texto={linkDoCadastro(c.token)} rotulo="Copiar link" />
                </div>
              </>
            )}
          </section>
        )}

        <section className={CLASSE_SECAO}>
          <h2 className={CLASSE_TITULO_SECAO}>Testar a conversa</h2>
          <p className={CLASSE_AJUDA}>Usa o que está salvo aqui embaixo. Bom para mostrar ao dono o bot já falando do lugar dele.</p>
          <div className="mt-4"><ConversaDeTeste origem={{ cadastro_id: c.id }} nome={c.nome} /></div>
        </section>

        <form action="/api/base" method="POST" className="flex flex-col gap-4">
          <input type="hidden" name="cadastro_id" value={c.id} />
          <CamposDaBase ficha={ficha} />
          {c.aplicado_em ? (
            <p className="text-sm text-neutral-400">
              Já está na conta. Para mudar o que o bot sabe, use a <a className="text-indigo-300 underline-offset-2 hover:underline" href={`/contas/${c.account_id}/gemini`}>base da conta</a>.
            </p>
          ) : (
            <section className={CLASSE_SECAO}>
              <h2 className={CLASSE_TITULO_SECAO}>Passar para a conta</h2>
              <p className={CLASSE_AJUDA}>
                O Instagram precisa estar conectado. O que está preenchido aqui troca o mesmo campo na conta; campo vazio não apaga nada. O bot começa a usar na hora.
              </p>
              <select name="conta_destino" aria-label="Conta" defaultValue={c.account_id ?? ""} className={CLASSE_CAMPO}>
                <option value="">Escolha a conta</option>
                {(contas ?? []).map((conta) => <option key={conta.id} value={conta.id}>{conta.page_name ?? conta.instagram_username}</option>)}
              </select>
              <div className="mt-4 flex flex-col gap-2 sm:flex-row">
                <button name="acao" value="salvar_cadastro" className={`${CLASSE_BOTAO_SALVAR} !mt-0`}>Só salvar</button>
                <button name="acao" value="aplicar_cadastro" className="rounded-xl bg-indigo-500 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-400">Passar para a conta</button>
              </div>
            </section>
          )}
        </form>

        <form action="/api/base" method="POST" className="flex justify-end">
          <input type="hidden" name="cadastro_id" value={c.id} />
          <button name="acao" value="excluir_cadastro" className="px-2 py-2 text-sm text-neutral-500 transition hover:text-red-300">Excluir este cadastro</button>
        </form>
      </div>
    </main>
  );
}
