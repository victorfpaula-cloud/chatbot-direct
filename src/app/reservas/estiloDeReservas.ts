// Partes de texto puro das telas de reserva (classes, ícones, link do WhatsApp).
//
// SEM "use client" de propósito: componente de SERVIDOR não consegue usar uma função ou montar um
// texto com algo que vem de um arquivo "use client". Recebe só uma referência, e a tela quebra ao
// abrir ("... is not a function"), sem o TypeScript nem o build avisarem. Foi o que aconteceu com a
// lista de espera em 23/12. Componente (com letra maiúscula) pode continuar vindo de lá.

export const CAMINHO_PESSOAS =
  "M17 21v-2a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v2M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM23 21v-2a4 4 0 0 0-3-3.87M17 3.13a4 4 0 0 1 0 7.75";
export const CAMINHO_TICKET =
  "M3 9a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v1a2 2 0 0 0 0 4v1a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-1a2 2 0 0 0 0-4V9z";

// Cartão do dia inteiro (cabeçalho + períodos), compartilhado entre a tela "Hoje"
// (PainelDeReservas.tsx, dados já prontos) e Antigas/Futuras (DiaComCarregamentoSobDemanda.tsx,
// dados sob demanda) — exportado daqui pra NUNCA mais os dois ficarem com aparência diferente por
// engano (foi exatamente isso que aconteceu: o vidro do Liquid Glass só tinha ido pra um dos dois).
// SEM `overflow-hidden` de propósito (regressão encontrada e corrigida: tinha voltado escondido
// no meio do resto do Liquid Glass) — com ele, a caixinha de "Editar" (que abre pra baixo, às
// vezes além da altura do cartão) ficava cortada, e o combo overflow-hidden + backdrop-blur +
// rounded-2xl num `<details>` que muda de altura (abre/fecha) é conhecido por dar rendering
// errado no Safari/WebKit — provavelmente a causa da "faixa cortada" relatada em Antigas/Futuras.
// [backdrop-filter:...]/[-webkit-backdrop-filter:...] no lugar de backdrop-blur-xl: mesmo blur de
// antes (24px), só que agora referenciando o filtro SVG de refração de borda (ver
// src/app/reservas/VidroLiquido.tsx, #vidro-painel) — efeito completo só no Chrome/Edge, Safari e
// Firefox ignoram a parte url(...) sozinhos e ficam só com o blur de sempre, sem quebrar nada.
export const CLASSE_CARTAO_DO_DIA =
  "animate-entrada relative rounded-2xl border-2 border-indigo-500/15 bg-white/[0.08] [backdrop-filter:blur(24px)_url(#vidro-painel)] [-webkit-backdrop-filter:blur(24px)_url(#vidro-painel)] shadow-[0_18px_42px_-16px_rgba(99,102,241,0.2),0_6px_14px_-6px_rgba(0,0,0,0.55)] before:absolute before:inset-x-[8%] before:top-0 before:z-10 before:h-[1.5px] before:bg-gradient-to-r before:from-transparent before:via-white/40 before:to-transparent before:content-[''] motion-reduce:animate-none";

/** Link de WhatsApp a partir do que o cliente digitou — assume DDI 55 (Brasil) quando o número
 * já não vem com um (10-11 dígitos é DDD+número, sem DDI). */
export function linkDoWhatsapp(numero: string): string {
  const digitos = numero.replace(/\D/g, "");
  const comDDI = digitos.length <= 11 ? `55${digitos}` : digitos;
  return `https://wa.me/${comDDI}`;
}
