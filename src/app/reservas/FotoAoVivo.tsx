import { Suspense, type ReactNode } from "react";
import { buscarFotoDePerfilDoCliente, buscarFotoDePerfilPorUsername } from "@/lib/metaMessaging";
import { buscarFotoDePerfilPelaApiDaSendPulse } from "@/lib/sendpulseApi";
import type { Reserva } from "./reservasCompartilhado";

type ContaComToken = { access_token: string | null; instagram_user_id: string | null } | null;

/**
 * `instagram_scoped_id` vem em 4 formatos: um ID de verdade da Meta, `sendpulse:<id>` (reserva
 * antiga, da ponte já desligada), `manual:…` (incluída à mão) ou `externo:…` (link público). Os dois
 * últimos não têm conversa no Direct, então não têm foto pra buscar. Também existe reserva sem ID.
 */
async function buscarFoto(reserva: Reserva, conta: ContaComToken): Promise<string | null> {
  const id = reserva.instagram_scoped_id;
  if (!id || id.startsWith("manual:") || id.startsWith("externo:")) return null;

  const foto = id.startsWith("sendpulse:")
    ? await buscarFotoDePerfilPelaApiDaSendPulse(id.slice("sendpulse:".length))
    : conta?.access_token
      ? await buscarFotoDePerfilDoCliente(conta.access_token, id)
      : null;
  if (foto) return foto;

  // Pelo @usuário às vezes funciona quando pelo ID não veio (conta pessoal comum, ou contato apagado
  // da SendPulse). Perfil privado continua sem foto: é limitação da própria Meta.
  const username = reserva.cliente_instagram_username;
  if (!username || !conta?.access_token || !conta.instagram_user_id) return null;
  return buscarFotoDePerfilPorUsername(conta.access_token, conta.instagram_user_id, username);
}

function Foto({ url }: { url: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={url} alt="" className="absolute inset-0 h-full w-full rounded-full object-cover" />;
}

async function FotoQuandoChegar({ busca }: { busca: Promise<string | null> }) {
  const url = await busca;
  return url ? <Foto url={url} /> : null;
}

/**
 * A foto de perfil de cada reserva, buscada na hora na Meta e nunca guardada no banco (o link dela
 * vence). A lista não espera por elas: cada foto entra por cima do ícone quando chega.
 *
 * Uma busca por pessoa, não por reserva. Foto cadastrada à mão (`foto_manual_url`) sempre vence.
 *
 * Cada foto devolvida só pode ser usada em UM lugar: passar o mesmo elemento pra dois componentes de
 * tela derruba a página nesta versão do Next ("Cannot read properties of null (reading 'fallback')").
 */
export function buscadorDeFotos(conta: ContaComToken): (reserva: Reserva) => ReactNode {
  const buscas = new Map<string, Promise<string | null>>();

  return (reserva) => {
    if (reserva.foto_manual_url) return <Foto url={reserva.foto_manual_url} />;

    const id = reserva.instagram_scoped_id;
    if (!buscas.has(id)) buscas.set(id, buscarFoto(reserva, conta));
    return (
      <Suspense fallback={null}>
        <FotoQuandoChegar busca={buscas.get(id)!} />
      </Suspense>
    );
  };
}
