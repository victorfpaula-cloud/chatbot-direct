import { criarClienteAdmin } from "@/lib/supabase/admin";
import { CAMPOS_DA_BASE, camposQueFaltam, limparFicha } from "@/lib/baseDoBot";
import { COLUNAS_DO_CADASTRO, linkDoCadastro, type Cadastro } from "@/lib/cadastros";
import { CamposDaBase } from "@/app/contas/CamposDaBase";
import { BotaoCopiar } from "@/app/contas/BotaoCopiar";
import {
  CLASSE_AJUDA, CLASSE_AVISO_ERRO, CLASSE_AVISO_SALVO, CLASSE_BOTAO_SALVAR, CLASSE_CAMPO_TEXTAREA, CLASSE_CHECKBOX, CLASSE_SECAO, CLASSE_TITULO_SECAO,
} from "../estilosDeCampo";

export const dynamic = "force-dynamic";

export default async function BasePage({ params, searchParams }: { params: { id: string }; searchParams: { erro?: string; salvo?: string } }) {
  const admin = criarClienteAdmin();
  const [{ data: config, error }, { data: conta }, { data: pedidos }] = await Promise.all([
    admin
      .from("chatbot_account_settings")
      .select("base_ficha, base_conhecimento, cardapio_receitas_habilitado, cardapio_receitas_texto")
      .eq("account_id", params.id)
      .maybeSingle(),
    admin.from("chatbot_accounts").select("page_name").eq("id", params.id).maybeSingle(),
    admin.from("chatbot_cadastros").select(COLUNAS_DO_CADASTRO).eq("account_id", params.id).is("aplicado_em", null)
      .order("criado_em", { ascending: false }).limit(1),
  ]);
  // Campos vazios por falha na leitura, salvos em seguida, apagariam a base.
  if (error) throw new Error("Não deu para carregar a base agora. Tente de novo.");

  const ficha = limparFicha(config?.base_ficha);
  const faltam = camposQueFaltam(ficha);
  const preenchidos = CAMPOS_DA_BASE.filter((c) => ficha[c.chave]).length;
  const pedido = (pedidos?.[0] ?? null) as Cadastro | null;
  const pedidoVale = pedido && new Date(pedido.expira_em).getTime() > Date.now();

  return (
    <>
      {searchParams.salvo && <div className={CLASSE_AVISO_SALVO}>Salvo. O bot já usa na próxima mensagem.</div>}
      {searchParams.erro && <div className={CLASSE_AVISO_ERRO}>{searchParams.erro}</div>}

      <section className={CLASSE_SECAO}>
        <div className="flex items-baseline justify-between gap-3">
          <h3 className={CLASSE_TITULO_SECAO}>{faltam.length === 0 ? "O essencial está completo" : "Ainda falta preencher"}</h3>
          <p className="shrink-0 text-sm text-neutral-400">{preenchidos} de {CAMPOS_DA_BASE.length} campos</p>
        </div>
        <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/10" aria-hidden="true">
          <div className="h-full rounded-full bg-indigo-400" style={{ width: `${(preenchidos / CAMPOS_DA_BASE.length) * 100}%` }} />
        </div>
        {faltam.length > 0 && (
          <div className="mt-4 flex flex-wrap gap-2">
            {faltam.map((c) => (
              <a key={c.chave} href={`#campo-${c.chave}`} className="rounded-full bg-amber-400/15 px-3 py-1.5 text-[13px] font-medium text-amber-200 transition hover:bg-amber-400/25">
                {c.titulo}
              </a>
            ))}
          </div>
        )}
      </section>

      <form action="/api/gemini-config" method="POST" className="flex flex-col gap-4">
        <input type="hidden" name="account_id" value={params.id} />
        <input type="hidden" name="ficha_presente" value="1" />
        <input type="hidden" name="duvidas_na_abertura" value={ficha.duvidas ?? ""} />
        <CamposDaBase ficha={ficha} />

        <section className={CLASSE_SECAO}>
          <h3 className={CLASSE_TITULO_SECAO}>Composição dos produtos</h3>
          <label className="mt-3 flex items-center gap-2 text-sm text-neutral-200">
            <input type="checkbox" name="cardapio_receitas_habilitado" defaultChecked={config?.cardapio_receitas_habilitado ?? false} className={CLASSE_CHECKBOX} />
            Usar quando perguntarem o que vai em um produto
          </label>
          <p className={CLASSE_AJUDA}>
            O bot descreve o produto de um jeito que dá vontade de provar. Ele nunca passa modo de preparo, quantidade nem marca, mesmo se pedirem.
          </p>
          <textarea
            name="cardapio_receitas_texto"
            aria-label="Composição dos produtos"
            rows={8}
            defaultValue={config?.cardapio_receitas_texto ?? ""}
            placeholder={"Exemplo:\nTorta de limão: massa amanteigada, creme de limão, leite condensado, merengue italiano."}
            className={CLASSE_CAMPO_TEXTAREA}
          />
        </section>

        <section className={CLASSE_SECAO}>
          <h3 className={CLASSE_TITULO_SECAO}>Outras informações</h3>
          <p className={CLASSE_AJUDA}>O que não couber em nenhum campo acima. Pode ficar vazio.</p>
          <textarea name="base_conhecimento" aria-label="Outras informações" rows={6} defaultValue={config?.base_conhecimento ?? ""} className={CLASSE_CAMPO_TEXTAREA} />
        </section>

        <button type="submit" className={`${CLASSE_BOTAO_SALVAR} !mt-0 w-full sm:w-auto`}>Salvar base</button>
      </form>

      <section className={CLASSE_SECAO}>
        <h3 className={CLASSE_TITULO_SECAO}>Pedir para o dono preencher</h3>
        {pedido?.enviado_em ? (
          <div className="mt-2 flex flex-col items-start gap-3">
            <p className="text-sm text-neutral-300">O dono já respondeu. Confira antes de o bot começar a usar.</p>
            <a href={`/contas/novos/${pedido.id}`} className={CLASSE_BOTAO_SALVAR}>Conferir respostas</a>
          </div>
        ) : pedido && pedidoVale ? (
          <div className="mt-2 flex flex-col gap-3">
            <p className="text-sm text-neutral-300">Mande este link para o dono. O que ele escrever só vai para o bot depois que você conferir.</p>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <code className="min-w-0 flex-1 break-all rounded-lg bg-black/30 px-3 py-2 text-xs text-indigo-200">{linkDoCadastro(pedido.token)}</code>
              <BotaoCopiar texto={linkDoCadastro(pedido.token)} rotulo="Copiar link" />
            </div>
          </div>
        ) : (
          <form action="/api/base" method="POST" className="mt-2">
            <input type="hidden" name="acao" value="criar_cadastro" />
            <input type="hidden" name="account_id" value={params.id} />
            <input type="hidden" name="nome" value={conta?.page_name ?? "Conta"} />
            <p className="text-sm text-neutral-300">Você manda um link, ele preenche pelo celular e você confere antes de usar.</p>
            <button type="submit" className={`${CLASSE_BOTAO_SALVAR} mt-3`}>Criar link</button>
          </form>
        )}
      </section>
    </>
  );
}
