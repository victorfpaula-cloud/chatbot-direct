import { hojeEmSaoPauloISO } from "@/lib/datas";

// Recados do middleware pro layout de /reservas, que não enxerga o endereço da página nem consegue
// gravar cookie. Só mudam o visual: nenhum deles dá acesso a nada.
export const CABECALHO_DE_VIDEO = "x-reservas-video";
export const CABECALHO_DE_CONTA_PAUSADA = "x-reservas-conta-pausada";
export const COOKIE_DO_VIDEO = "reservas_video_do_dia";

/**
 * O vídeo de abertura toca só na primeira abertura do app no dia.
 *
 * Abrir pelo ícone da tela de início chega SEM Referer (não existe página anterior); trocar de tela
 * lá dentro sempre chega com o Referer de uma página nossa. sessionStorage e cookie gravado pela
 * própria página já foram tentados e falharam no iPhone instalado: por isso quem decide e grava o
 * cookie é o servidor.
 */
export function abreComVideo(cabecalhos: Headers, diaDoUltimoVideo: string | undefined): boolean {
  if (diaDoUltimoVideo === hojeEmSaoPauloISO()) return false;

  const referer = cabecalhos.get("referer");
  if (!referer) return true;
  try {
    const origem = new URL(referer);
    return !(origem.host === cabecalhos.get("host") && origem.pathname.startsWith("/reservas"));
  } catch {
    return true;
  }
}
