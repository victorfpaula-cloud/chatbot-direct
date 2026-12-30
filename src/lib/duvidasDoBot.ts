import type { criarClienteAdmin } from "@/lib/supabase/admin";
import { agruparDuvidas, juntarDuvida, limparFicha, TRECHOS_DE_NAO_SEI, type DuvidaAberta } from "@/lib/baseDoBot";

type Admin = ReturnType<typeof criarClienteAdmin>;

/** Perguntas que o bot não soube responder e ninguém ensinou nem dispensou ainda (as conversas ficam 30 dias). */
export async function buscarDuvidasAbertas(admin: Admin, contaId: string): Promise<DuvidaAberta[]> {
  const [{ data, error }, { data: resolvidas, error: erroNasResolvidas }] = await Promise.all([
    admin
      .from("chatbot_atendimentos")
      .select("id, mensagem_recebida, resposta_enviada, criado_em, cliente_nome, cliente_username")
      .eq("account_id", contaId)
      .eq("tipo_resposta", "gemini")
      .or(TRECHOS_DE_NAO_SEI.map((t) => `resposta_enviada.ilike."%${t}%"`).join(","))
      .order("criado_em", { ascending: false })
      .limit(300),
    admin.from("chatbot_perguntas_resolvidas").select("atendimento_id").eq("account_id", contaId),
  ]);
  if (error ?? erroNasResolvidas) throw new Error((error ?? erroNasResolvidas)!.message);
  const fora = new Set((resolvidas ?? []).map((r) => r.atendimento_id));
  return agruparDuvidas((data ?? []).filter((l) => !fora.has(l.id)));
}

/** Tira da lista. Só ids que são mesmo desta conta. */
export async function dispensarDuvida(admin: Admin, contaId: string, ids: string[]): Promise<void> {
  const { data, error } = await admin.from("chatbot_atendimentos").select("id").eq("account_id", contaId).in("id", ids.slice(0, 300));
  if (error) throw new Error(error.message);
  if (!data?.length) return;
  const { error: erroAoGravar } = await admin
    .from("chatbot_perguntas_resolvidas")
    .upsert(data.map(({ id }) => ({ atendimento_id: id, account_id: contaId })), { onConflict: "atendimento_id" });
  if (erroAoGravar) throw new Error(erroAoGravar.message);
}

/** Guarda a resposta certa no campo "Dúvidas já respondidas": vale já na próxima mensagem. */
export async function ensinarResposta(admin: Admin, contaId: string, pergunta: string, resposta: string): Promise<void> {
  if (!pergunta.trim() || !resposta.trim()) throw new Error("Escreva a pergunta e a resposta.");
  const { data, error } = await admin.from("chatbot_account_settings").select("base_ficha").eq("account_id", contaId).maybeSingle();
  if (error) throw new Error(error.message);
  const ficha = limparFicha(data?.base_ficha);
  const duvidas = juntarDuvida(ficha.duvidas, pergunta.slice(0, 500), resposta.slice(0, 2000));
  if (duvidas.length > 20_000) throw new Error("O campo Dúvidas já respondidas está cheio. Apague as antigas na tela Base.");
  const { error: erroAoGravar } = await admin
    .from("chatbot_account_settings")
    .upsert({ account_id: contaId, base_ficha: { ...ficha, duvidas }, updated_at: new Date().toISOString() }, { onConflict: "account_id" });
  if (erroAoGravar) throw new Error(erroAoGravar.message);
}
