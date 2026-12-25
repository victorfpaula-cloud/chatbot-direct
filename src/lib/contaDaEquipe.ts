import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { criarClienteAdmin } from "@/lib/supabase/admin";
import {
  NOME_DO_COOKIE_DE_SESSAO,
  NOME_DO_HEADER_DE_CARIMBO,
  lerCarimboDeVerificacao,
} from "@/lib/funcionarios-cookie";

/** O funcionário desta página, pelo carimbo que o middleware já conferiu (sem consultar o banco). */
export const lerFuncionarioDoCarimbo = cache(() =>
  lerCarimboDeVerificacao(
    headers().get(NOME_DO_HEADER_DE_CARIMBO) ?? undefined,
    cookies().get(NOME_DO_COOKIE_DE_SESSAO)?.value,
    process.env.FUNCIONARIO_SESSAO_SECRET
  )
);

/**
 * Pausar a conta (botão "Pausar" em /contas) corta o acesso da equipe na abertura seguinte.
 *
 * Essa conferência ficava no middleware, que roda perto do celular e longe do banco: 1 segundo
 * parado a cada abertura. Aqui ela roda ao lado do banco. O layout espera por ela antes de mandar
 * qualquer coisa: conta pausada não chega a "abrir" o app. As rotas de /api/reservas têm a própria
 * conferência (resolverAutorDaAcao).
 *
 * Falha na consulta deixa passar: nunca desloga ninguém por engano.
 */
export const exigirContaAtiva = cache(async (): Promise<void> => {
  const funcionario = await lerFuncionarioDoCarimbo();
  if (!funcionario) return;

  const { data: conta, error } = await criarClienteAdmin()
    .from("chatbot_accounts")
    .select("active")
    .eq("id", funcionario.contaId)
    .maybeSingle();

  if (error) console.error("Falha ao conferir se a conta segue ativa, deixando passar:", error);
  if (conta && !conta.active) redirect("/reservas/login?indisponivel=1");
});
