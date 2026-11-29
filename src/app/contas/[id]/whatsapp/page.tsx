import { criarClienteAdmin } from "@/lib/supabase/admin";
import { Interruptor } from "@/app/contas/Interruptor";
import { CartaoDeSecao } from "../CartaoDeSecao";
import {
  CLASSE_CAMPO,
  CLASSE_CAMPO_TEXTAREA,
  CLASSE_RÓTULO,
  CLASSE_AJUDA,
  CLASSE_BOTAO_SALVAR,
  CLASSE_AVISO_SALVO,
  CLASSE_AVISO_ERRO,
  CLASSE_ESTADO_DESLIGADO,
} from "../estilosDeCampo";

// Mesmo domínio custom de src/middleware.ts e de LinkExternoEditor.tsx — automesa.com.br/<slug>
// é reescrito por trás pra /r/<slug>. O webhook do WhatsApp usa o mesmo valor (ver
// DOMINIO_RESERVA_EXTERNA em api/webhook/whatsapp/route.ts).
const DOMINIO_RESERVA_EXTERNA = "automesa.com.br";
const MENSAGEM_LINK_RESERVA_PADRAO = "Você pode fazer sua reserva direto por aqui: {link}";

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
  const [{ data: config }, { data: contaChatbot }] = await Promise.all([
    admin
      .from("chatbot_whatsapp_contas")
      .select("phone_number_id, access_token, habilitado, mensagem_link_reserva")
      .eq("account_id", params.id)
      .maybeSingle(),
    admin.from("chatbot_accounts").select("slug").eq("id", params.id).maybeSingle(),
  ]);

  const slug = contaChatbot?.slug ?? null;
  const linkDeReserva = slug ? `https://${DOMINIO_RESERVA_EXTERNA}/${slug}` : null;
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

        <CartaoDeSecao
          titulo="Link de reserva"
          descricao='Quando alguém escreve a palavra-chave de reserva (configurada na aba Reserva) pelo WhatsApp, o bot NÃO inicia o fluxo de perguntas usado no Instagram — em vez disso manda esse link, pra pessoa reservar direto por lá.'
        >
          {linkDeReserva ? (
            <div className="rounded-xl border border-emerald-800/40 bg-emerald-950/30 px-3.5 py-2.5">
              <a
                href={linkDeReserva}
                target="_blank"
                rel="noreferrer"
                className="truncate text-sm text-emerald-300 underline underline-offset-2"
              >
                {linkDeReserva}
              </a>
            </div>
          ) : (
            <p className="text-sm text-amber-400">
              Essa conta ainda não tem um link de reserva configurado — defina o slug na aba{" "}
              <a href={`/contas/${params.id}/reserva`} className="underline underline-offset-2">
                Reserva
              </a>
              . Até lá, quem pedir reserva pelo WhatsApp cai na resposta normal do Gemini.
            </p>
          )}

          <div>
            <label className={CLASSE_RÓTULO}>Mensagem enviada junto com o link</label>
            <textarea
              name="mensagem_link_reserva"
              rows={2}
              defaultValue={config?.mensagem_link_reserva ?? MENSAGEM_LINK_RESERVA_PADRAO}
              className={CLASSE_CAMPO_TEXTAREA}
            />
            <p className={CLASSE_AJUDA}>
              Use <code>{"{link}"}</code> no lugar onde o link deve aparecer. Se você remover o{" "}
              <code>{"{link}"}</code> por engano, ele é acrescentado no final mesmo assim — nunca
              fica de fora da mensagem.
            </p>
          </div>
        </CartaoDeSecao>

        <CartaoDeSecao
          titulo="Quando o dono responde pelo celular"
          descricao="Pra número que já está logado no WhatsApp Business App (a maioria), não precisa deixar de usar o app no celular — a Meta chama isso de Coexistência. O dono continua respondendo normalmente por lá quando quiser."
        >
          <p className="text-sm text-neutral-400">
            Toda vez que o dono responder um cliente pelo próprio app, o bot fica <strong>calado
            com aquele cliente por 24h</strong> — sem nenhuma ação manual necessária. Se o cliente
            escrever de novo depois desse prazo sem o dono ter respondido de novo nesse meio
            tempo, o bot volta a responder sozinho. Isso evita o bot e o dono respondendo a mesma
            pessoa ao mesmo tempo.
          </p>
        </CartaoDeSecao>

        <button type="submit" className={CLASSE_BOTAO_SALVAR}>
          Salvar configuração
        </button>
      </form>
    </div>
  );
}
