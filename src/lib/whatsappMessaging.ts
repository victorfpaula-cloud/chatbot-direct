const GRAPH_API_VERSION = "v21.0";

/**
 * Manda uma mensagem de texto livre pro WhatsApp de um cliente — via Meta Cloud API direta (sem
 * BSP terceiro, mesmo Meta App já usado pro Instagram). Só funciona dentro da janela de 24h desde
 * a última mensagem do cliente (texto livre sem template aprovado) — igual a regra do Direct.
 */
export async function enviarMensagemWhatsApp(
  phoneNumberId: string,
  accessToken: string,
  paraWaId: string,
  texto: string
): Promise<void> {
  const resposta = await fetch(
    `https://graph.facebook.com/${GRAPH_API_VERSION}/${phoneNumberId}/messages`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: paraWaId,
        type: "text",
        text: { body: texto },
      }),
      cache: "no-store",
    }
  );

  if (!resposta.ok) {
    const corpoErro = await resposta.text().catch(() => "");
    throw new Error(`Falha ao enviar mensagem de WhatsApp (status ${resposta.status}): ${corpoErro}`);
  }
}
