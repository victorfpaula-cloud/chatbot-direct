import Link from "next/link";
import { criarClienteAdmin } from "@/lib/supabase/admin";
import { CAMPOS_DA_BASE } from "@/lib/baseDoBot";
import { COLUNAS_DO_CADASTRO, linkDoCadastro, type Cadastro } from "@/lib/cadastros";
import { CLASSE_AVISO_ERRO, CLASSE_BOTAO_SALVAR, CLASSE_CAMPO, CLASSE_SECAO, CLASSE_TITULO_SECAO } from "../[id]/estilosDeCampo";
import { BotaoCopiar } from "../BotaoCopiar";

export const dynamic = "force-dynamic";

const dia = (iso: string) => new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit" }).format(new Date(iso));

function situacao(c: Cadastro): { texto: string; cor: string } {
  if (c.aplicado_em) return { texto: `Na conta desde ${dia(c.aplicado_em)}`, cor: "text-emerald-300" };
  if (c.enviado_em) return { texto: `Respondeu em ${dia(c.enviado_em)}`, cor: "text-amber-300" };
  if (new Date(c.expira_em).getTime() < Date.now()) return { texto: "Link vencido", cor: "text-neutral-500" };
  return { texto: `Esperando o dono desde ${dia(c.criado_em)}`, cor: "text-neutral-400" };
}

export default async function NovosClientesPage({ searchParams }: { searchParams: { erro?: string } }) {
  const { data, error } = await criarClienteAdmin().from("chatbot_cadastros").select(COLUNAS_DO_CADASTRO).order("criado_em", { ascending: false }).limit(50);
  const cadastros = (data ?? []) as Cadastro[];

  return (
    <main className="mx-auto max-w-3xl px-3 py-6 sm:px-6 sm:py-10">
      <Link href="/contas" className="text-sm text-neutral-400 hover:text-neutral-300">&larr; Voltar pras contas</Link>
      <h1 className="mt-4 text-2xl font-semibold text-neutral-50">Novo cliente</h1>
      <p className="mt-1.5 text-sm text-neutral-400">O dono preenche pelo link, você confere, testa a conversa e passa para a conta dele.</p>

      {(searchParams.erro || error) && <div className={CLASSE_AVISO_ERRO}>{searchParams.erro ?? "Não deu para carregar a lista agora."}</div>}

      <form action="/api/base" method="POST" className={`${CLASSE_SECAO} mt-5`}>
        <input type="hidden" name="acao" value="criar_cadastro" />
        <label htmlFor="nome" className={CLASSE_TITULO_SECAO}>Nome do lugar</label>
        <div className="mt-1.5 flex flex-col gap-2 sm:flex-row sm:items-end">
          <input id="nome" name="nome" required maxLength={80} placeholder="Exemplo: Cantina da Praça" className={`${CLASSE_CAMPO} flex-1`} />
          <button type="submit" className={`${CLASSE_BOTAO_SALVAR} !mt-0 w-full shrink-0 sm:w-auto`}>Criar</button>
        </div>
      </form>

      {cadastros.length > 0 && (
        <ul className="mt-5 flex flex-col gap-3">
          {cadastros.map((c) => {
            const s = situacao(c);
            const aberto = !c.aplicado_em && new Date(c.expira_em).getTime() > Date.now();
            return (
              <li key={c.id} className={`${CLASSE_SECAO} flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between`}>
                <div className="min-w-0">
                  <p className="truncate font-semibold text-neutral-100">{c.nome}</p>
                  <p className="mt-0.5 text-sm">
                    <span className={s.cor}>{s.texto}</span>
                    <span className="text-neutral-500">, {Object.keys(c.ficha ?? {}).length} de {CAMPOS_DA_BASE.length} campos</span>
                  </p>
                </div>
                <div className="flex gap-2">
                  {aberto && <BotaoCopiar texto={linkDoCadastro(c.token)} rotulo="Copiar link" />}
                  <Link href={`/contas/novos/${c.id}`} className={`${CLASSE_BOTAO_SALVAR} !mt-0 !py-2`}>Abrir</Link>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </main>
  );
}
