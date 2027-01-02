import { CLASSE_AVISO_ERRO, CLASSE_CAMPO, CLASSE_RÓTULO, CLASSE_SECAO } from "@/app/contas/[id]/estilosDeCampo";
import { BotaoDeEnvio } from "@/app/contas/BotaoDeEnvio";

export const dynamic = "force-dynamic";

export default function LoginDaFranquiaPage({ searchParams }: { searchParams: { erro?: string } }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-5 py-10">
      <h1 className="text-2xl font-semibold text-neutral-50">Área da franquia</h1>
      <p className="mt-1.5 text-neutral-400">Acompanhe o atendimento de todas as suas unidades.</p>
      {searchParams.erro && <div role="alert" className={CLASSE_AVISO_ERRO}>{searchParams.erro}</div>}
      <form action="/api/franquia/login" method="POST" className={`${CLASSE_SECAO} mt-5 flex flex-col gap-4 !p-5`}>
        <div>
          <label htmlFor="usuario" className={CLASSE_RÓTULO}>Usuário</label>
          <input id="usuario" name="usuario" required autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="username" className={CLASSE_CAMPO} />
        </div>
        <div>
          <label htmlFor="senha" className={CLASSE_RÓTULO}>Senha</label>
          <input id="senha" name="senha" type="password" required autoComplete="current-password" className={CLASSE_CAMPO} />
        </div>
        <BotaoDeEnvio rotulo="Entrar" enviando="Entrando..." className="rounded-xl bg-indigo-500 px-5 py-3 font-semibold text-white transition hover:bg-indigo-400" />
      </form>
    </main>
  );
}
