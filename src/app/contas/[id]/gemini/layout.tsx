import type { ReactNode } from "react";
import { criarClienteAdmin } from "@/lib/supabase/admin";
import { situacaoDasDuvidas } from "@/lib/duvidasDoDono";
import { Interruptor } from "@/app/contas/Interruptor";
import { CLASSE_ESTADO_DESLIGADO } from "../estilosDeCampo";
import TelasDaBase from "./TelasDaBase";

export const dynamic = "force-dynamic";

export default async function BaseDoBotLayout({ children, params }: { children: ReactNode; params: { id: string } }) {
  const admin = criarClienteAdmin();
  const [{ data: config }, { data: conta }, duvidas] = await Promise.all([
    admin.from("chatbot_account_settings").select("chatbot_direct_habilitado").eq("account_id", params.id).maybeSingle(),
    admin.from("chatbot_accounts").select("shoppinghub").eq("id", params.id).maybeSingle(),
    // Só o número da aba: se falhar, a tela abre igual.
    situacaoDasDuvidas(admin, params.id).then((s) => s.abertas.length + s.paraAprovar.length).catch(() => 0),
  ]);

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h2 className="text-xl font-semibold text-neutral-50">Base do bot</h2>
        <p className="mt-1.5 text-sm text-neutral-400">Tudo que ele usa para responder no Direct.</p>
      </div>
      {conta?.shoppinghub ? (
        <div className={CLASSE_ESTADO_DESLIGADO}>
          <p className="text-sm text-neutral-400">Esta conta é respondida pelo aplicativo do shopping. A base dela fica lá, então não há nada para preencher aqui.</p>
        </div>
      ) : config?.chatbot_direct_habilitado === false ? (
        <div className={CLASSE_ESTADO_DESLIGADO}>
          <p className="text-sm text-neutral-400">O Chatbot Direct está desligado nesta conta, então o bot não responde. Ligue para preencher a base.</p>
          <form action="/api/contas/direct-status" method="POST">
            <input type="hidden" name="account_id" value={params.id} />
            <input type="hidden" name="habilitar" value="1" />
            <input type="hidden" name="redirect_to" value={`/contas/${params.id}/gemini`} />
            <Interruptor ligado={false} rotulo="Ativar Chatbot Direct" />
          </form>
        </div>
      ) : (
        <>
          <TelasDaBase contaId={params.id} duvidas={duvidas} />
          {children}
        </>
      )}
    </div>
  );
}
