import crypto from "crypto";
import type { criarClienteAdmin } from "@/lib/supabase/admin";
import { limparFicha, REGRAS_PADRAO, TOM_PADRAO, type FichaDaBase } from "@/lib/baseDoBot";

type Admin = ReturnType<typeof criarClienteAdmin>;
export type Cadastro = {
  id: string; token: string; nome: string; account_id: string | null; ficha: FichaDaBase;
  criado_em: string; expira_em: string; enviado_em: string | null; aplicado_em: string | null;
};
export const COLUNAS_DO_CADASTRO = "id, token, nome, account_id, ficha, criado_em, expira_em, enviado_em, aplicado_em";
export const linkDoCadastro = (token: string) => `https://www.automesa.com.br/cadastro/${token}`;

/** Link que o próprio dono preenche. Numa conta que já existe, os campos vêm com o que já está na base. */
export async function criarCadastro(admin: Admin, nome: string, contaId: string | null): Promise<Cadastro> {
  let ficha: FichaDaBase = {};
  if (contaId) {
    const { data, error } = await admin.from("chatbot_account_settings").select("base_ficha").eq("account_id", contaId).maybeSingle();
    if (error) throw new Error(error.message);
    ficha = limparFicha(data?.base_ficha);
  }
  const { data, error } = await admin
    .from("chatbot_cadastros")
    .insert({ nome: nome.trim().slice(0, 80), account_id: contaId, ficha, token: crypto.randomBytes(24).toString("base64url") })
    .select(COLUNAS_DO_CADASTRO)
    .single();
  if (error) throw new Error(error.message);
  return data as Cadastro;
}

/** O link vale 30 dias e fecha quando as informações vão para a conta. */
export async function cadastroDoLink(admin: Admin, token: string): Promise<Cadastro | null> {
  if (!/^[\w-]{32}$/.test(token)) return null;
  const { data, error } = await admin.from("chatbot_cadastros").select(COLUNAS_DO_CADASTRO).eq("token", token).maybeSingle();
  if (error) throw new Error(error.message);
  const cadastro = data as Cadastro | null;
  return cadastro && !cadastro.aplicado_em && new Date(cadastro.expira_em).getTime() > Date.now() ? cadastro : null;
}

/** Leva as informações para a conta. Campo que o dono deixou vazio não apaga o que a conta já tem. */
export async function aplicarCadastro(admin: Admin, cadastro: Cadastro, contaId: string): Promise<void> {
  const [{ data: conta, error: erroNaConta }, { data: config, error }] = await Promise.all([
    admin.from("chatbot_accounts").select("id, shoppinghub").eq("id", contaId).maybeSingle(),
    admin.from("chatbot_account_settings").select("base_ficha, tom_de_voz, guardrails").eq("account_id", contaId).maybeSingle(),
  ]);
  if (erroNaConta ?? error) throw new Error((erroNaConta ?? error)!.message);
  if (!conta) throw new Error("Conta não encontrada.");
  if (conta.shoppinghub) throw new Error("A conta do shopping usa a base do próprio aplicativo dela.");
  const { error: erroAoGravar } = await admin.from("chatbot_account_settings").upsert(
    {
      account_id: contaId,
      base_ficha: { ...limparFicha(config?.base_ficha), ...limparFicha(cadastro.ficha) },
      ...(!config?.tom_de_voz?.trim() && !config?.guardrails?.trim() && { tom_de_voz: TOM_PADRAO, guardrails: REGRAS_PADRAO }),
      updated_at: new Date().toISOString(),
    },
    { onConflict: "account_id" }
  );
  if (erroAoGravar) throw new Error(erroAoGravar.message);
  const { error: erroNoCadastro } = await admin
    .from("chatbot_cadastros")
    .update({ account_id: contaId, aplicado_em: new Date().toISOString() })
    .eq("id", cadastro.id);
  if (erroNoCadastro) throw new Error(erroNoCadastro.message);
}
