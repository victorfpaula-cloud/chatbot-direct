// O Instagram recusa mensagem com mais de 1.000 caracteres (o cliente ficava sem resposta nenhuma).
export const LIMITE_DE_CARACTERES_DO_DIRECT = 950;

/** Divide um texto longo em partes que cabem no Direct, cortando de preferência em parágrafo,
 * depois em linha, fim de frase e espaço. Texto que já cabe volta intacto, numa parte só. */
export function dividirMensagemLonga(texto: string, limite = LIMITE_DE_CARACTERES_DO_DIRECT): string[] {
  const partes: string[] = [];
  let resto = texto;
  while (resto.length > limite) {
    const trecho = resto.slice(0, limite);
    let corte = 0;
    for (const separador of ["\n\n", "\n", ". ", "! ", "? ", " "]) {
      const posicao = trecho.lastIndexOf(separador);
      // Só aceita corte depois da metade, pra não sobrar um pedacinho solto.
      if (posicao >= limite / 2) {
        corte = posicao + separador.length;
        break;
      }
    }
    if (!corte) {
      corte = limite;
      // Não parte um emoji ao meio.
      const codigo = resto.charCodeAt(corte - 1);
      if (codigo >= 0xd800 && codigo <= 0xdbff) corte -= 1;
    }
    partes.push(resto.slice(0, corte).trim());
    resto = resto.slice(corte).trim();
  }
  if (partes.length === 0) return [texto];
  if (resto) partes.push(resto);
  return partes.filter(Boolean);
}
