import { createHash, randomBytes } from "crypto";
import { criarClienteAdmin } from "@/lib/supabase/admin";

// Chaves de acesso do MCP (Muse). Só o hash SHA-256 é guardado (chatbot_agent_keys); a chave
// inteira só aparece uma vez, na criação.
export const REGEX_CHAVE = /^cd_[0-9a-f]{48}$/;

export function hashChave(chave: string): string {
  return createHash("sha256").update(chave).digest("hex");
}

export function gerarChave(): { chave: string; prefixo: string; hash: string } {
  const chave = `cd_${randomBytes(24).toString("hex")}`;
  return { chave, prefixo: chave.slice(0, 7), hash: hashChave(chave) };
}

export function extrairChave(req: Request): string | null {
  const auth = req.headers.get("authorization") ?? "";
  const m = /^Bearer\s+(\S+)$/i.exec(auth);
  const candidata = m?.[1] ?? req.headers.get("x-api-key") ?? "";
  return REGEX_CHAVE.test(candidata) ? candidata : null;
}

export type ChaveValida = { id: string; nome: string; escopo: "leitura" | "total" };

export async function validarChave(req: Request): Promise<ChaveValida | null> {
  const chave = extrairChave(req);
  if (!chave) return null;
  const admin = criarClienteAdmin();
  const { data } = await admin
    .from("chatbot_agent_keys")
    .select("id, nome, escopo, ultimo_uso")
    .eq("key_hash", hashChave(chave))
    .is("revogada_em", null)
    .maybeSingle();
  if (!data) return null;
  // Atualiza "último uso" no máximo 1x por minuto (não vira escrita a cada chamada).
  if (!data.ultimo_uso || Date.now() - new Date(data.ultimo_uso).getTime() > 60_000) {
    await admin.from("chatbot_agent_keys").update({ ultimo_uso: new Date().toISOString() }).eq("id", data.id);
  }
  return { id: data.id, nome: data.nome, escopo: data.escopo };
}
