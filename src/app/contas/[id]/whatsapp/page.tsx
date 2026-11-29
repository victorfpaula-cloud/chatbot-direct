import { criarClienteAdmin } from "@/lib/supabase/admin";
import { Interruptor } from "@/app/contas/Interruptor";
import { CartaoDeSecao } from "../CartaoDeSecao";
import {
  CLASSE_CAMPO,
  CLASSE_RÓTULO,
  CLASSE_AJUDA,
  CLASSE_BOTAO_SALVAR,
  CLASSE_AVISO_SALVO,
  CLASSE_AVISO_ERRO,
  CLASSE_ESTADO_DESLIGADO,
} from "../estilosDeCampo";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

// WhatsApp direto via Meta Cloud API (28/11/2026, pedido do Victor) — mesma função única do
// Direct (responde com Gemini/base de conhecimento, sem fluxo de reserva/lead), só que no
// WhatsApp da conta. Vive numa tabela própria (chatbot_whatsapp_contas), mesmo espírito do
// Cardápio digital — por isso o toggle/ações passam por /api/contas/whatsapp-acao em vez das
// colunas de chatbot_account_settings.
export default async function WhatsAppConfigPage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams: { erro?: string; salvo?: string };
}) {
  const admin = criarClienteAdmin();
  const { data: config } = await admin
    .from("chatbot_whatsapp_contas")
    .select("phone_number_id, access_token, habilitado")
    .eq("account_id", params.id)
    .maybeSingle();

  const voltar = `/contas/${params.id}/whatsapp`;

  if (!config?.habilitado) {
    return (
      <div className="flex flex-col gap-4">
        <div>
          <h2 className="text-xl font-semibold text-neutral-50">WhatsApp</h2>
          <p className="mt-1.5 text-sm text-neutral-400">
            Responde automaticamente quem mandar mensagem no WhatsApp da conta — mesma
            configuração de tom de voz e base de conhecimento já usada no Direct. Só responde, sem
            fluxo de reserva/lead.
          </p>
        </div>

        <div className={CLASSE_ESTADO_DESLIGADO}>
          <p className="text-sm text-neutral-400">
            WhatsApp está desativado pra essa conta — a configuração fica escondida até você
            ativar.
          </p>
          <form action="/api/contas/whatsapp-acao" method="POST">
            <input type="hidden" name="account_id" value={params.id} />
            <input type="hidden" name="acao" value="habilitar" />
            <input type="hidden" name="habilitar" value="1" />
            <input type="hidden" name="redirect_to" value={voltar} />
            <Interruptor ligado={false} rotulo="Ativar WhatsApp" />
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-neutral-50">WhatsApp</h2>
          <p className="mt-1.5 text-sm text-neutral-400">
            Responde automaticamente quem mandar mensagem no WhatsApp da conta — mesma
            configuração de tom de voz e base de conhecimento já usada no Direct. Só responde, sem
            fluxo de reserva/lead.
          </p>
        </div>
        <form action="/api/contas/whatsapp-acao" method="POST" className="shrink-0">
          <input type="hidden" name="account_id" value={params.id} />
          <input type="hidden" name="acao" value="habilitar" />
          <input type="hidden" name="habilitar" value="0" />
          <input type="hidden" name="redirect_to" value={voltar} />
          <Interruptor
            ligado={true}
            rotulo="WhatsApp ativo"
            mensagemConfirmarDesligar="Tem certeza que deseja desativar o WhatsApp nessa conta? O número para de responder até você ativar de novo."
          />
        </form>
      </div>

      {searchParams.salvo && <div className={CLASSE_AVISO_SALVO}>Configuração salva.</div>}
      {searchParams.erro && <div className={CLASSE_AVISO_ERRO}>{searchParams.erro}</div>}

      <form action="/api/contas/whatsapp-acao" method="POST" className="flex flex-col gap-4">
        <input type="hidden" name="account_id" value={params.id} />
        <input type="hidden" name="acao" value="salvar" />

        <CartaoDeSecao
          titulo="Dados do número"
          descricao="Vem do painel da Meta (WhatsApp Cloud API), depois que o número for registrado no mesmo Meta App já usado pro Instagram da conta."
        >
          <div>
            <label className={CLASSE_RÓTULO}>Phone Number ID</label>
            <input
              name="phone_number_id"
              defaultValue={config?.phone_number_id ?? ""}
              placeholder="ex: 109876543210987"
              className={CLASSE_CAMPO}
            />
          </div>

          <div>
            <label className={CLASSE_RÓTULO}>Access Token</label>
            <input
              name="access_token"
              type="password"
              placeholder={config?.access_token ? "•••••••••••••• (já salvo — digite pra trocar)" : "Token de acesso da Meta pra esse número"}
              className={CLASSE_CAMPO}
              autoComplete="new-password"
            />
            <p className={CLASSE_AJUDA}>
              Por segurança o token não aparece aqui depois de salvo. Deixe em branco pra manter o
              atual, ou digite um novo pra substituir.
            </p>
          </div>
        </CartaoDeSecao>

        <button type="submit" className={CLASSE_BOTAO_SALVAR}>
          Salvar configuração
        </button>
      </form>
    </div>
  );
}
