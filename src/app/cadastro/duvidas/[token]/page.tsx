import { criarClienteAdmin } from "@/lib/supabase/admin";
import { buscarPerguntasDoDono, contaDoLink } from "@/lib/duvidasDoDono";
import { BotaoDeEnvio } from "@/app/contas/BotaoDeEnvio";
import { CLASSE_AVISO_ERRO, CLASSE_AVISO_SALVO, CLASSE_CAMPO_TEXTAREA, CLASSE_SECAO } from "@/app/contas/[id]/estilosDeCampo";
import { Rascunho } from "../../[token]/Rascunho";

export const dynamic = "force-dynamic";
export const metadata = { title: "Perguntas dos seus clientes" };

export default async function DuvidasDoDonoPage({
  params,
  searchParams,
}: {
  params: { token: string };
  searchParams: { enviado?: string; vazio?: string; falhou?: string };
}) {
  const admin = criarClienteAdmin();
  const conta = await contaDoLink(admin, params.token);
  const perguntas = conta ? await buscarPerguntasDoDono(admin, conta.id) : [];

  if (!conta || perguntas.length === 0) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-6 text-center">
        <h1 className="text-xl font-semibold text-neutral-50">{conta ? "Nenhuma pergunta por enquanto" : "Este link não está mais aberto"}</h1>
        <p className="mt-2 text-sm text-neutral-400">
          {conta ? "Tudo respondido, obrigado! Quando aparecerem dúvidas novas, elas chegam neste mesmo link." : "Peça um link novo para quem enviou este."}
        </p>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-2xl px-4 py-8 sm:px-6 sm:py-12">
      <h1 className="text-balance text-2xl font-semibold text-neutral-50 sm:text-3xl">{conta.nome}</h1>
      <p className="mt-2 text-[15px] leading-relaxed text-neutral-300">
        Seus clientes perguntaram isto no Instagram e o atendimento automático não soube responder. Escreva do seu jeito, a gente arruma o texto. Pule o
        que não quiser responder.
      </p>

      {searchParams.enviado && <div role="status" className={CLASSE_AVISO_SALVO}>Recebemos, obrigado! Se quiser, ainda dá para mudar ou completar.</div>}
      {searchParams.vazio && <div role="alert" className={CLASSE_AVISO_ERRO}>Nenhuma resposta nova para enviar.</div>}
      {searchParams.falhou && <div role="alert" className={CLASSE_AVISO_ERRO}>Não deu para enviar agora. O que você escreveu continua aqui: tente de novo.</div>}

      <form action={`/api/cadastro/duvidas/${params.token}`} method="POST" className="mt-6 flex flex-col gap-3">
        {perguntas.map((p) => (
          <div key={p.id} className={CLASSE_SECAO}>
            <label htmlFor={`resposta_${p.id}`} className="block text-pretty text-base font-medium leading-snug text-neutral-100">{p.pergunta}</label>
            {p.atendimento_ids.length > 1 && <p className="mt-1 text-[13px] text-neutral-400">{p.atendimento_ids.length} clientes perguntaram</p>}
            <textarea
              id={`resposta_${p.id}`}
              name={`resposta_${p.id}`}
              rows={2}
              maxLength={2000}
              defaultValue={p.resposta ?? ""}
              placeholder="Sua resposta"
              className={`${CLASSE_CAMPO_TEXTAREA} !text-base`}
            />
          </div>
        ))}
        <BotaoDeEnvio
          rotulo="Enviar respostas"
          enviando="Enviando, leva alguns segundos..."
          className="mt-2 rounded-xl bg-indigo-500 px-6 py-3.5 text-base font-semibold text-white transition hover:bg-indigo-400"
        />
      </form>
      <Rascunho chave={params.token} enviado={Boolean(searchParams.enviado)} />
    </main>
  );
}
