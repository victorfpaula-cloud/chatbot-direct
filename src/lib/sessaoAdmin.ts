/**
 * Confere de verdade se a sessão do painel (Supabase Auth) é de um administrador.
 *
 * getSession() sozinho só LÊ o cookie: não confere a assinatura do token, então um cookie forjado
 * passava por sessão válida. getClaims() confere a assinatura (localmente quando o projeto usa
 * chave assimétrica; senão pergunta ao servidor do Supabase) e continua renovando o token vencido
 * como antes. Quem não tem cookie do Supabase (funcionário, visitante) não gera chamada de rede.
 *
 * O projeto Supabase é compartilhado com outros produtos: estar logado não basta, a pessoa precisa
 * estar na lista abaixo (os usuários que já existiam em 22/12/2026). Pra liberar alguém novo, some
 * o id do usuário na variável ADMIN_USER_IDS (separados por vírgula) na Vercel.
 */
const ADMINS = [
  "98c2ea20-5c00-4ca4-8452-7639e44957f6",
  "2d5ffb5e-8b3d-4042-93f5-2957dcd193d7",
  "6a776367-8c6d-42a9-ab67-240d38493cef",
  "67602771-afbf-4352-bc8c-37795c1faa6c",
];

export type ResultadoDaSessaoAdmin =
  | { tipo: "admin"; email: string | null }
  | { tipo: "sem_acesso" }
  | { tipo: "sem_sessao" };

type ClienteComClaims = {
  auth: {
    getClaims: () => Promise<{ data: { claims: { sub?: string; email?: string } } | null; error: unknown }>;
  };
};

export async function verificarSessaoAdmin(supabase: ClienteComClaims): Promise<ResultadoDaSessaoAdmin> {
  try {
    const { data } = await supabase.auth.getClaims();
    const id = data?.claims?.sub;
    if (!id) return { tipo: "sem_sessao" };
    const extras = (process.env.ADMIN_USER_IDS ?? "").split(",").map((v) => v.trim()).filter(Boolean);
    if (!ADMINS.includes(id) && !extras.includes(id)) return { tipo: "sem_acesso" };
    return { tipo: "admin", email: data?.claims?.email ?? null };
  } catch (erro) {
    // Token ilegível/forjado ou falha inesperada: nunca libera.
    console.error("Falha ao verificar sessão do painel:", erro);
    return { tipo: "sem_sessao" };
  }
}
