import { criarClienteAdmin } from "@/lib/supabase/admin";
import { Interruptor } from "@/app/contas/Interruptor";
import {
  CLASSE_CAMPO_TEXTAREA,
  CLASSE_RÓTULO,
  CLASSE_AJUDA,
  CLASSE_CHECKBOX,
  CLASSE_BOTAO_SALVAR,
  CLASSE_AVISO_SALVO,
  CLASSE_AVISO_ERRO,
  CLASSE_ESTADO_DESLIGADO,
  CLASSE_SECAO,
  CLASSE_TITULO_SECAO,
} from "../estilosDeCampo";

export const dynamic = "force-dynamic";

export default async function GeminiConfigPage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams: { erro?: string; salvo?: string };
}) {
  const admin = criarClienteAdmin();

  const { data: config } = await admin
    .from("chatbot_account_settings")
    .select(
      "tom_de_voz, guardrails, base_conhecimento, chatbot_direct_habilitado, cardapio_receitas_habilitado, cardapio_receitas_texto, midia_direct_habilitada"
    )
    .eq("account_id", params.id)
    .maybeSingle();

  // Chatbot Direct desligado nessa conta (chavinha "Direct" em /contas) — mesmo espírito das
  // telas de Reserva/Agendamento/Busca ao Vivo. Ver comentário igual em palavras-chave/page.tsx.
  if (config?.chatbot_direct_habilitado === false) {
    return (
      <div className="flex flex-col gap-4">
        <div>
          <h2 className="text-xl font-semibold text-neutral-50">Gemini — atendimento por IA</h2>
          <p className="mt-1.5 text-sm text-neutral-400">
            Usado quando a mensagem do cliente não bate com nenhuma palavra-chave.
          </p>
        </div>

        <div className={CLASSE_ESTADO_DESLIGADO}>
          <p className="text-sm text-neutral-400">
            Chatbot Direct está desativado pra essa conta — a configuração fica escondida e o bot
            nunca responde por palavra-chave/Gemini até você ativar.
          </p>
          <form action="/api/contas/direct-status" method="POST">
            <input type="hidden" name="account_id" value={params.id} />
            <input type="hidden" name="habilitar" value="1" />
            <input type="hidden" name="redirect_to" value={`/contas/${params.id}/gemini`} />
            <Interruptor ligado={false} rotulo="Ativar Chatbot Direct" />
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h2 className="text-xl font-semibold text-neutral-50">Gemini — atendimento por IA</h2>
        <p className="mt-1.5 text-sm text-neutral-400">
          Usado quando a mensagem do cliente não bate com nenhuma palavra-chave. Deixa em branco pra
          não responder nesses casos.
        </p>
      </div>

      {searchParams.salvo && <div className={CLASSE_AVISO_SALVO}>Configuração salva.</div>}
      {searchParams.erro && <div className={CLASSE_AVISO_ERRO}>{searchParams.erro}</div>}

      <form action="/api/gemini-config" method="POST" className="flex flex-col gap-4">
        <input type="hidden" name="account_id" value={params.id} />

        <div>
          <label className={CLASSE_RÓTULO}>
            Base de conhecimento (sobre o negócio, cardápio, horários, endereço etc.)
          </label>
          <textarea
            name="base_conhecimento"
            rows={16}
            defaultValue={config?.base_conhecimento ?? ""}
            placeholder="Cola aqui tudo que o Gemini precisa saber pra responder bem"
            className={CLASSE_CAMPO_TEXTAREA}
          />
        </div>

        <div>
          <label className={CLASSE_RÓTULO}>Tom de voz</label>
          <textarea
            name="tom_de_voz"
            rows={3}
            defaultValue={config?.tom_de_voz ?? ""}
            placeholder="Ex: jovem, descontraído, fala como uma conversa entre amigos, sem formalidade"
            className={CLASSE_CAMPO_TEXTAREA}
          />
        </div>

        <div>
          <label className={CLASSE_RÓTULO}>Guardrails (o que ele NUNCA pode fazer ou falar)</label>
          <textarea
            name="guardrails"
            rows={8}
            defaultValue={config?.guardrails ?? ""}
            placeholder="Ex: nunca falar de política, religião, concorrentes; nunca fazer reserva ou anotar pedido direto"
            className={CLASSE_CAMPO_TEXTAREA}
          />
        </div>

        <div className={CLASSE_SECAO}>
          <label className="flex items-center gap-2 text-sm text-neutral-200">
            <input
              type="checkbox"
              name="cardapio_receitas_habilitado"
              defaultChecked={config?.cardapio_receitas_habilitado ?? false}
              className={CLASSE_CHECKBOX}
            />
            Cardápio e receitas
          </label>
          <p className={CLASSE_AJUDA}>
            Cole abaixo a composição de cada produto (ex: o que vai na torta de limão). O Gemini
            descreve o produto por completo — camadas, componentes, do que é feito (ex:
            &quot;mousseline de limão coberto com chantilly e raspas de limão&quot;) — de um jeito
            que desperte vontade de experimentar. O que ele nunca revela, mesmo se pedirem: modo de
            preparo/passo a passo, proporção ou quantidade de cada ingrediente, e marca específica
            usada. Esse comportamento é fixo, não dá pra mudar por aqui.
          </p>
          <textarea
            name="cardapio_receitas_texto"
            rows={10}
            defaultValue={config?.cardapio_receitas_texto ?? ""}
            placeholder={"Ex:\nTorta de limão: massa amanteigada, creme de limão, leite condensado, merengue italiano.\nBrigadeiro gourmet: chocolate belga, leite condensado, manteiga, granulado nobre."}
            className={`${CLASSE_CAMPO_TEXTAREA} mt-3`}
          />
        </div>

        <div className={CLASSE_SECAO}>
          <input type="hidden" name="midia_presente" value="1" />
          <label className="flex items-center gap-2 text-sm text-neutral-200">
            <input
              type="checkbox"
              name="midia_direct_habilitada"
              defaultChecked={config?.midia_direct_habilitada ?? true}
              className={CLASSE_CHECKBOX}
            />
            Responder áudio, foto e marcação em story
          </label>
          <p className={CLASSE_AJUDA}>
            O bot ouve o áudio e responde como se fosse uma mensagem escrita (inclusive para reservar), olha a
            foto antes de responder e agradece quando alguém marca a conta num story, uma vez por dia por
            pessoa. Vídeo, figurinha e post compartilhado continuam sem resposta.
          </p>
        </div>

        <button type="submit" className={CLASSE_BOTAO_SALVAR}>
          Salvar configuração
        </button>
      </form>
    </div>
  );
}
