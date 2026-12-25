import { headers } from "next/headers";

/**
 * O desenho da borda de vidro (feDisplacementMap) pesa mais que o resto da página inteira e só
 * navegador Chromium mostra. Safari, qualquer navegador de iPhone e Firefox ignoram: pra esses, não
 * vai no HTML. (Chrome de iPhone se identifica como "CriOS", não "Chrome".)
 */
export function navegadorMostraVidro(): boolean {
  return /Chrom(e|ium)\//.test(headers().get("user-agent") ?? "");
}
