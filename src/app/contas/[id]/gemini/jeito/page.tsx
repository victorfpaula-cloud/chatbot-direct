import { criarClienteAdmin } from "@/lib/supabase/admin";
import { REGRAS_PADRAO, TOM_PADRAO } from "@/lib/baseDoBot";
import {
  CLASSE_AJUDA, CLASSE_AVISO_ERRO, CLASSE_AVISO_SALVO, CLASSE_BOTAO_SALVAR, CLASSE_CAMPO_TEXTAREA, CLASSE_CHECKBOX, CLASSE_SECAO, CLASSE_TITULO_SECAO,
} from "../../estilosDeCampo";

export const dynamic = "force-dynamic";

export default async function JeitoPage({ params, searchParams }: { params: { id: string }; searchParams: { erro?: string; salvo?: string } }) {
  const { data: config, error } = await criarClienteAdmin()
    .from("chatbot_account_settings")
    .select("tom_de_voz, guardrails, midia_direct_habilitada")
    .eq("account_id", params.id)
    .maybeSingle();
  if (error) throw new Error("Não deu para carregar agora. Tente de novo.");
  const sugerido = !config?.tom_de_voz?.trim() && !config?.guardrails?.trim();

  return (
    <>
      {searchParams.salvo && <div className={CLASSE_AVISO_SALVO}>Salvo. O bot já usa na próxima mensagem.</div>}
      {searchParams.erro && <div className={CLASSE_AVISO_ERRO}>{searchParams.erro}</div>}
      {sugerido && <div className={CLASSE_AVISO_SALVO}>Deixei uma sugestão pronta. Ajuste se quiser e salve.</div>}

      <form action="/api/gemini-config" method="POST" className="flex flex-col gap-4">
        <input type="hidden" name="account_id" value={params.id} />
        <input type="hidden" name="tela" value="jeito" />

        <section className={CLASSE_SECAO}>
          <h3 className={CLASSE_TITULO_SECAO}>Tom de voz</h3>
          <p className={CLASSE_AJUDA}>
            Como a casa fala. Se houver uma frase de efeito, escreva &quot;Nosso jargão é: ...&quot; e ele usa no máximo uma vez por conversa.
          </p>
          <textarea name="tom_de_voz" aria-label="Tom de voz" rows={7} defaultValue={sugerido ? TOM_PADRAO : config?.tom_de_voz ?? ""} className={CLASSE_CAMPO_TEXTAREA} />
        </section>

        <section className={CLASSE_SECAO}>
          <h3 className={CLASSE_TITULO_SECAO}>O que ele nunca pode fazer</h3>
          <p className={CLASSE_AJUDA}>Não precisa explicar como agir quando ele não souber algo: ele já passa o contato da casa.</p>
          <textarea name="guardrails" aria-label="O que ele nunca pode fazer" rows={12} defaultValue={sugerido ? REGRAS_PADRAO : config?.guardrails ?? ""} className={CLASSE_CAMPO_TEXTAREA} />
        </section>

        <section className={CLASSE_SECAO}>
          <h3 className={CLASSE_TITULO_SECAO}>Áudio, foto e story</h3>
          <input type="hidden" name="midia_presente" value="1" />
          <label className="mt-3 flex items-center gap-2 text-sm text-neutral-200">
            <input type="checkbox" name="midia_direct_habilitada" defaultChecked={config?.midia_direct_habilitada ?? true} className={CLASSE_CHECKBOX} />
            Responder áudio, foto e marcação em story
          </label>
          <p className={CLASSE_AJUDA}>
            Ele ouve o áudio, olha a foto e agradece a marcação uma vez por dia por pessoa. Vídeo, figurinha e post compartilhado ficam sem resposta.
          </p>
        </section>

        <button type="submit" className={`${CLASSE_BOTAO_SALVAR} !mt-0 w-full sm:w-auto`}>Salvar jeito</button>
      </form>
    </>
  );
}
