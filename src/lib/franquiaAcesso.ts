import crypto from "node:crypto";
import { cookies } from "next/headers";
import type { criarClienteAdmin } from "@/lib/supabase/admin";
import { gerarHashDeSenha, gerarTokenDeSessao, senhaConfere } from "@/lib/funcionarios";

type Admin = ReturnType<typeof criarClienteAdmin>;

// Login do franqueador: separado do painel e do login da equipe. Só abre /franquia, e só a franquia dele.
export const COOKIE_DA_FRANQUIA = "chatbot_franquia_sessao";
export const DIAS_DA_SESSAO = 30;
const TENTATIVAS = 5;
const MINUTOS_DE_ESPERA = 15;

const hashDoToken = (token: string) => crypto.createHash("sha256").update(token).digest("hex");
// Usuário que não existe gasta o mesmo tempo de conferência: não dá para descobrir quem existe.
let hashDeMentira: string | null = null;

export async function entrarNaFranquia(admin: Admin, usuario: string, senha: string): Promise<{ token: string } | { erro: string }> {
  const incorreto = { erro: "Usuário ou senha incorretos." };
  const { data: acesso, error } = await admin
    .from("chatbot_franquia_acessos")
    .select("id, senha_hash, falhas, bloqueado_ate")
    .ilike("usuario", usuario.replace(/[\\%_]/g, (c) => `\\${c}`))
    .maybeSingle();
  if (error) return { erro: "Não deu para entrar agora. Tente de novo." };
  if (!acesso) {
    senhaConfere(senha, (hashDeMentira ??= gerarHashDeSenha("x")));
    return incorreto;
  }
  if (acesso.bloqueado_ate && new Date(acesso.bloqueado_ate).getTime() > Date.now()) {
    return { erro: `Muitas tentativas. Espere ${MINUTOS_DE_ESPERA} minutos e tente de novo.` };
  }
  if (!senhaConfere(senha, acesso.senha_hash)) {
    const falhas = acesso.falhas + 1;
    const estourou = falhas >= TENTATIVAS;
    await admin
      .from("chatbot_franquia_acessos")
      .update({ falhas: estourou ? 0 : falhas, bloqueado_ate: estourou ? new Date(Date.now() + MINUTOS_DE_ESPERA * 60_000).toISOString() : null })
      .eq("id", acesso.id);
    return incorreto;
  }
  const token = gerarTokenDeSessao();
  const { error: erroNaSessao } = await admin
    .from("chatbot_franquia_sessoes")
    .insert({ token_hash: hashDoToken(token), acesso_id: acesso.id, expira_em: new Date(Date.now() + DIAS_DA_SESSAO * 86_400_000).toISOString() });
  if (erroNaSessao) return { erro: "Não deu para entrar agora. Tente de novo." };
  await admin.from("chatbot_franquia_acessos").update({ falhas: 0, bloqueado_ate: null, ultimo_login_em: new Date().toISOString() }).eq("id", acesso.id);
  return { token };
}

/** Id da franquia de quem está logado, conferido no banco a cada abertura. */
export async function franquiaDaSessao(admin: Admin): Promise<string | null> {
  const token = cookies().get(COOKIE_DA_FRANQUIA)?.value;
  if (!token) return null;
  const { data, error } = await admin
    .from("chatbot_franquia_sessoes")
    .select("expira_em, chatbot_franquia_acessos(franquia_id)")
    .eq("token_hash", hashDoToken(token))
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data || new Date(data.expira_em).getTime() <= Date.now()) return null;
  return (data.chatbot_franquia_acessos as unknown as { franquia_id: string } | null)?.franquia_id ?? null;
}

export async function sairDaFranquia(admin: Admin): Promise<void> {
  const token = cookies().get(COOKIE_DA_FRANQUIA)?.value;
  if (token) await admin.from("chatbot_franquia_sessoes").delete().eq("token_hash", hashDoToken(token));
}
