import { criarClienteAdmin } from "@/lib/supabase/admin";
import { cadastroDoLink } from "@/lib/cadastros";
import { CamposDaBase } from "@/app/contas/CamposDaBase";
import { CLASSE_AVISO_ERRO, CLASSE_AVISO_SALVO } from "@/app/contas/[id]/estilosDeCampo";
import { Rascunho } from "./Rascunho";

export const dynamic = "force-dynamic";

export default async function CadastroDoDonoPage({
  params,
  searchParams,
}: {
  params: { token: string };
  searchParams: { enviado?: string; vazio?: string; falhou?: string };
}) {
  const cadastro = await cadastroDoLink(criarClienteAdmin(), params.token);

  if (!cadastro) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-6 text-center">
        <h1 className="text-xl font-semibold text-neutral-50">Este link não está mais aberto</h1>
        <p className="mt-2 text-sm text-neutral-400">Peça um link novo para quem enviou este.</p>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6 sm:py-12">
      <h1 className="text-balance text-2xl font-semibold text-neutral-50 sm:text-3xl">{cadastro.nome}</h1>
      <p className="mt-2 text-[15px] leading-relaxed text-neutral-300">
        Conte sobre o seu negócio. É com isso que o atendimento automático vai responder seus clientes no Instagram. Escreva do seu jeito e
        pule o que não se aplica.
      </p>

      {searchParams.enviado && <div role="status" className={CLASSE_AVISO_SALVO}>Recebemos, obrigado! Se lembrar de mais alguma coisa, complete aqui e envie de novo.</div>}
      {searchParams.vazio && <div role="alert" className={CLASSE_AVISO_ERRO}>Preencha pelo menos um campo antes de enviar.</div>}
      {searchParams.falhou && <div role="alert" className={CLASSE_AVISO_ERRO}>Não deu para enviar agora. O que você escreveu continua aqui: tente de novo.</div>}

      <form action={`/api/cadastro/${params.token}`} method="POST" className="mt-6 flex flex-col gap-4">
        <CamposDaBase ficha={cadastro.ficha} paraODono />
        <button type="submit" className="rounded-xl bg-indigo-500 px-6 py-3.5 text-base font-semibold text-white transition hover:bg-indigo-400">
          {cadastro.enviado_em ? "Enviar de novo" : "Enviar informações"}
        </button>
        <p className="text-center text-xs text-neutral-500">Não escreva senhas nem dados de cartão aqui.</p>
      </form>
      <Rascunho chave={params.token} enviado={Boolean(searchParams.enviado)} />
    </main>
  );
}
