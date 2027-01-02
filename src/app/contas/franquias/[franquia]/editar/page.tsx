import Link from "next/link";
import { notFound } from "next/navigation";
import { criarClienteAdmin } from "@/lib/supabase/admin";
import { formatarInstanteEmSaoPaulo } from "@/lib/datas";
import { BotaoCopiar } from "@/app/contas/BotaoCopiar";
import { CLASSE_AVISO_ERRO, CLASSE_AVISO_SALVO, CLASSE_BOTAO_SALVAR, CLASSE_CAMPO, CLASSE_CHECKBOX, CLASSE_RÓTULO, CLASSE_SECAO, CLASSE_TITULO_SECAO } from "@/app/contas/[id]/estilosDeCampo";

export const dynamic = "force-dynamic";

const ENDERECO = "https://www.automesa.com.br/franquia";
const AVISOS: Record<string, string> = { salvo: "Franquia salva.", acesso: "Acesso criado. Agora é só mandar o endereço, o usuário e a senha.", removido: "Acesso removido. Quem estava dentro já saiu." };

export default async function EditarFranquiaPage({ params, searchParams }: { params: { franquia: string }; searchParams: Record<string, string | undefined> }) {
  const admin = criarClienteAdmin();
  const [{ data: franquia }, { data: contas }, { data: unidades }, { data: acessos }] = await Promise.all([
    admin.from("chatbot_franquias").select("id, nome").eq("id", params.franquia).maybeSingle(),
    admin.from("chatbot_accounts").select("id, page_name, instagram_username, shoppinghub").order("page_name"),
    admin.from("chatbot_franquia_unidades").select("account_id, franquia_id, apelido"),
    admin.from("chatbot_franquia_acessos").select("id, usuario, ultimo_login_em").eq("franquia_id", params.franquia).order("criado_em"),
  ]);
  if (!franquia) notFound();
  const ligacao = new Map((unidades ?? []).map((u) => [u.account_id, u]));
  // Conta do shopping e conta que já é de outra franquia não entram na lista.
  const podem = (contas ?? []).filter((c) => !c.shoppinghub && (ligacao.get(c.id)?.franquia_id ?? franquia.id) === franquia.id);
  const aviso = Object.keys(AVISOS).find((k) => searchParams[k]);

  return (
    <main className="mx-auto max-w-3xl px-4 py-6 sm:px-6 sm:py-10">
      <Link href={`/contas/franquias/${franquia.id}`} className="text-sm text-neutral-400 hover:text-neutral-300">&larr; Ver o painel</Link>
      <h1 className="mt-4 break-words text-2xl font-semibold text-neutral-50">{franquia.nome}</h1>
      {aviso && <div className={CLASSE_AVISO_SALVO}>{AVISOS[aviso]}</div>}
      {searchParams.erro && <div className={CLASSE_AVISO_ERRO}>{searchParams.erro}</div>}

      <form action="/api/contas/franquias" method="POST" className={`${CLASSE_SECAO} mt-5 flex flex-col gap-4 !p-4`}>
        <input type="hidden" name="acao" value="salvar" />
        <input type="hidden" name="franquia_id" value={franquia.id} />
        <div>
          <label htmlFor="nome" className={CLASSE_RÓTULO}>Nome da franquia</label>
          <input id="nome" name="nome" required maxLength={80} defaultValue={franquia.nome} className={CLASSE_CAMPO} />
        </div>
        <fieldset>
          <legend className={CLASSE_TITULO_SECAO}>Unidades</legend>
          <p className="mt-1 text-[13px] text-neutral-400">Marque as contas desta marca. O nome curto é o que aparece no painel.</p>
          <ul className="mt-2 divide-y divide-white/10">
            {podem.map((c) => (
              <li key={c.id} className="flex flex-col gap-1 py-3 sm:flex-row sm:items-center sm:gap-4">
                <label className="flex min-w-0 flex-1 items-start gap-3">
                  <input type="checkbox" name="unidade" value={c.id} defaultChecked={ligacao.has(c.id)} className={`${CLASSE_CHECKBOX} mt-1 shrink-0`} />
                  <span className="min-w-0"><span className="block break-words text-neutral-100">{c.page_name}</span><span className="block text-[13px] text-neutral-500">@{c.instagram_username}</span></span>
                </label>
                <input name={`apelido_${c.id}`} aria-label={`Nome curto de ${c.page_name}`} maxLength={40} defaultValue={ligacao.get(c.id)?.apelido ?? ""} placeholder="Nome curto, como Centro" className={`${CLASSE_CAMPO} sm:!w-56`} />
              </li>
            ))}
          </ul>
        </fieldset>
        <button type="submit" className={`${CLASSE_BOTAO_SALVAR} !mt-0`}>Salvar</button>
      </form>

      <section className={`${CLASSE_SECAO} mt-4 !p-4`}>
        <h2 className={CLASSE_TITULO_SECAO}>Quem pode ver o painel</h2>
        <p className="mt-1 text-[13px] text-neutral-400">Crie um usuário para o dono da franquia. Ele vê só os números desta franquia, sem mensagens nem nomes de clientes, e não mexe em nada.</p>
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2"><span className="break-all text-sm text-neutral-200">{ENDERECO.replace("https://www.", "")}</span><BotaoCopiar texto={ENDERECO} rotulo="Copiar endereço" /></div>
        {(acessos ?? []).length > 0 && (
          <ul className="mt-3 divide-y divide-white/10">
            {acessos!.map((a) => (
              <li key={a.id} className="flex items-center justify-between gap-3 py-2.5">
                <span className="min-w-0"><span className="block break-words text-neutral-100">{a.usuario}</span><span className="block text-[13px] text-neutral-500">{a.ultimo_login_em ? `Entrou em ${formatarInstanteEmSaoPaulo(a.ultimo_login_em)}` : "Ainda não entrou"}</span></span>
                <form action="/api/contas/franquias" method="POST">
                  <input type="hidden" name="acao" value="remover_acesso" /><input type="hidden" name="franquia_id" value={franquia.id} /><input type="hidden" name="acesso_id" value={a.id} />
                  <button type="submit" className="px-2 py-2 text-sm text-neutral-400 hover:text-red-300">Remover</button>
                </form>
              </li>
            ))}
          </ul>
        )}
        <form action="/api/contas/franquias" method="POST" className="mt-4 grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <input type="hidden" name="acao" value="criar_acesso" /><input type="hidden" name="franquia_id" value={franquia.id} />
          <div><label htmlFor="usuario" className={CLASSE_RÓTULO}>Usuário</label><input id="usuario" name="usuario" required maxLength={60} autoCapitalize="none" autoComplete="off" className={CLASSE_CAMPO} /></div>
          <div><label htmlFor="senha" className={CLASSE_RÓTULO}>Senha, 8 caracteres ou mais</label><input id="senha" name="senha" type="text" required minLength={8} maxLength={200} autoCapitalize="none" autoComplete="off" className={CLASSE_CAMPO} /></div>
          <button type="submit" className={`${CLASSE_BOTAO_SALVAR} !mt-0`}>Criar acesso</button>
        </form>
      </section>

      <form action="/api/contas/franquias" method="POST" className="mt-6">
        <input type="hidden" name="acao" value="desfazer" /><input type="hidden" name="franquia_id" value={franquia.id} />
        <details>
          <summary className="cursor-pointer text-sm text-neutral-500 hover:text-neutral-300">Desfazer esta franquia</summary>
          <p className="mt-2 text-sm text-neutral-400">As contas e os históricos ficam. Só o grupo e os acessos do dono deixam de existir.</p>
          <button type="submit" className="mt-3 rounded-xl border border-red-900 bg-red-950 px-5 py-2.5 text-sm font-semibold text-red-300">Desfazer</button>
        </details>
      </form>
    </main>
  );
}
