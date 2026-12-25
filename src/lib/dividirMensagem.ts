// A Meta recusa mensagem com mais de 1.000 bytes (o cliente ficava sem resposta nenhuma). São bytes,
// não letras: acento ocupa 2 e emoji ocupa 4.
export const LIMITE_DE_BYTES_DO_DIRECT = 950;

const emBytes = (texto: string) => new TextEncoder().encode(texto).length;

/** O começo do texto que cabe numa mensagem, sem partir um emoji ao meio. */
function comecoQueCabe(texto: string): string {
  let comeco = "";
  let usados = 0;
  for (const letra of Array.from(texto)) {
    usados += emBytes(letra);
    if (usados > LIMITE_DE_BYTES_DO_DIRECT) break;
    comeco += letra;
  }
  return comeco;
}

/** Divide um texto longo em partes que cabem no Direct, cortando de preferência em parágrafo,
 * depois em linha, fim de frase e espaço. Texto que já cabe volta intacto, numa parte só. */
export function dividirMensagemLonga(texto: string): string[] {
  const partes: string[] = [];
  let resto = texto;
  while (emBytes(resto) > LIMITE_DE_BYTES_DO_DIRECT) {
    const trecho = comecoQueCabe(resto);
    let corte = trecho.length;
    for (const separador of ["\n\n", "\n", ". ", "! ", "? ", " "]) {
      const posicao = trecho.lastIndexOf(separador);
      // Só aceita corte depois da metade, pra não sobrar um pedacinho solto.
      if (posicao >= trecho.length / 2) {
        corte = posicao + separador.length;
        break;
      }
    }
    partes.push(resto.slice(0, corte).trim());
    resto = resto.slice(corte).trim();
  }
  if (partes.length === 0) return [texto];
  if (resto) partes.push(resto);
  return partes.filter(Boolean);
}
