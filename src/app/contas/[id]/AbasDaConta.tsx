"use client";

import { usePathname } from "next/navigation";

const ABAS_POR_SERVICO = [
  { segmento: "palavras-chave", rotulo: "Palavras-chave", chave: "directHabilitado" as const },
  { segmento: "gemini", rotulo: "Gemini", chave: "directHabilitado" as const },
  { segmento: "reserva", rotulo: "Reserva", chave: "reservaHabilitada" as const },
  { segmento: "agendamento", rotulo: "Agendamento", chave: "agendamentoHabilitado" as const },
  { segmento: "busca", rotulo: "Busca ao Vivo", chave: "buscaHabilitada" as const },
  { segmento: "leads", rotulo: "Leads", chave: "leadsHabilitado" as const },
  { segmento: "whatsapp", rotulo: "WhatsApp", chave: "whatsappHabilitado" as const },
];

const ABAS_FINAIS = [
  { segmento: "atendimentos", rotulo: "Atendimentos" },
  { segmento: "relatorios", rotulo: "Relatórios" },
  { segmento: "ignorados", rotulo: "Ignorados" },
  { segmento: "funcionarios", rotulo: "Funcionários" },
];

/**
 * Menu de abas de cada conta, agora ESCONDENDO a aba de um serviço (Direct/Reserva/Agendamento/
 * Busca ao Vivo) quando ele está desligado naquela conta — antes as abas apareciam sempre,
 * pra toda conta, mesmo numa que nunca vai usar reserva nem agendamento (ex: uma conta só de
 * atendimento automático) — isso é exatamente o "muito rolo" que o Victor reportou. Palavras-
 * chave/Gemini entraram no mesmo grupo condicional (chave "directHabilitado"): existe conta que
 * contrata só Reserva sem contratar o Chatbot Direct, então nem essas duas fazem sentido pra ela.
 * As chavinhas de verdade (ligar/desligar) ficam nos cartões de /contas (ver ChavesDeServico.tsx)
 * — aqui só decide o que mostrar, não liga nem desliga nada. Agendador de Stories NÃO tem aba
 * aqui de propósito (mesmo estando disponível) — com muitos serviços ligados numa conta, essa
 * barra já quebra em duas linhas, e Stories é acessado com pouca frequência (é mais visual/status
 * do que configuração); o link pra ele mora no menu "⋯" de cada cartão em /contas.
 */
export default function AbasDaConta({
  contaId,
  directHabilitado,
  reservaHabilitada,
  agendamentoHabilitado,
  buscaHabilitada,
  leadsHabilitado,
  whatsappHabilitado,
}: {
  contaId: string;
  directHabilitado: boolean;
  reservaHabilitada: boolean;
  agendamentoHabilitado: boolean;
  buscaHabilitada: boolean;
  leadsHabilitado: boolean;
  whatsappHabilitado: boolean;
}) {
  const pathname = usePathname();
  const flags = {
    directHabilitado,
    reservaHabilitada,
    agendamentoHabilitado,
    buscaHabilitada,
    leadsHabilitado,
    whatsappHabilitado,
  };

  const abas = [...ABAS_POR_SERVICO.filter((aba) => flags[aba.chave]), ...ABAS_FINAIS];

  return (
    // Sem backdrop-filter aqui de propósito — essa barra já vive DENTRO do shell da conta (ver
    // [id]/layout.tsx), que já tem seu próprio backdrop-filter. Empilhar blur dentro de blur foi
    // exatamente o que deu artefato visual conhecido no Safari/WebKit quando tentamos isso com os
    // cartões de reserva dentro do painel do dia — aqui só um fundo sólido, sem filtro próprio.
    <nav className="mt-6 flex gap-1 overflow-x-auto rounded-xl border border-neutral-800 bg-neutral-950/60 p-1.5 [scrollbar-width:none] sm:flex-wrap sm:overflow-visible">
      {abas.map((aba, i) => {
        const href = `/contas/${contaId}/${aba.segmento}`;
        const ativa = pathname?.startsWith(href) ?? false;

        return (
          <span key={aba.segmento} className="flex shrink-0 items-center gap-1">
            {aba.segmento === "atendimentos" && i > 0 ? <span aria-hidden="true" className="mx-1 h-5 w-px bg-neutral-700" /> : null}
          <a
            href={href}
            // px/text um pouco mais enxutos que antes (era px-3 text-sm) — combinado com o max-w
            // maior do shell (ver [id]/layout.tsx), é o que faz essas abas caberem numa linha só
            // em telas de tablet/desktop em vez de "Funcionários" sozinho quebrando pra linha de
            // baixo com espaço sobrando nas laterais.
            className={`shrink-0 rounded-lg px-3 py-2 text-[13px] whitespace-nowrap transition sm:px-2.5 sm:py-1.5 ${
              ativa
                ? "bg-indigo-500 font-medium text-white shadow-md shadow-indigo-950/40"
                : "text-neutral-300 hover:bg-neutral-800"
            }`}
          >
            {aba.rotulo}
          </a>
          </span>
        );
      })}
    </nav>
  );
}
