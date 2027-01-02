import type { criarClienteAdmin } from "@/lib/supabase/admin";

type Admin = ReturnType<typeof criarClienteAdmin>;

/** Deixa a franquia com exatamente estas unidades. Nunca puxa conta de outra franquia nem a do shopping. */
export async function salvarUnidades(admin: Admin, franquiaId: string, unidades: { conta: string; apelido: string }[]): Promise<void> {
  const [{ data: contas, error }, { data: atuais, error: erroNasAtuais }] = await Promise.all([
    admin.from("chatbot_accounts").select("id, shoppinghub"),
    admin.from("chatbot_franquia_unidades").select("account_id, franquia_id"),
  ]);
  if (error ?? erroNasAtuais) throw new Error((error ?? erroNasAtuais)!.message);
  const deOutra = new Set((atuais ?? []).filter((a) => a.franquia_id !== franquiaId).map((a) => a.account_id));
  const podem = new Set((contas ?? []).filter((c) => !c.shoppinghub && !deOutra.has(c.id)).map((c) => c.id));
  const ficam = unidades.filter((u) => podem.has(u.conta));
  if (ficam.length > 0) {
    const { error: e } = await admin
      .from("chatbot_franquia_unidades")
      .upsert(ficam.map((u) => ({ account_id: u.conta, franquia_id: franquiaId, apelido: u.apelido || null })), { onConflict: "account_id" });
    if (e) throw new Error(e.message);
  }
  const saem = (atuais ?? []).filter((a) => a.franquia_id === franquiaId && !ficam.some((f) => f.conta === a.account_id)).map((a) => a.account_id);
  if (saem.length > 0) {
    const { error: e } = await admin.from("chatbot_franquia_unidades").delete().eq("franquia_id", franquiaId).in("account_id", saem);
    if (e) throw new Error(e.message);
  }
}
