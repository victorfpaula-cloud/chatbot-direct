import { criarClienteAdmin } from "@/lib/supabase/admin";
import { ConversaDeTeste } from "@/app/contas/ConversaDeTeste";

export const dynamic = "force-dynamic";

export default async function TestarPage({ params }: { params: { id: string } }) {
  const { data: conta } = await criarClienteAdmin().from("chatbot_accounts").select("page_name").eq("id", params.id).maybeSingle();
  return (
    <>
      <p className="text-sm text-neutral-400">Ele responde como no Direct, mas nada é enviado nem fica guardado.</p>
      <ConversaDeTeste origem={{ conta_id: params.id }} nome={conta?.page_name ?? "Conta"} />
    </>
  );
}
