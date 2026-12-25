import { Fragment } from "react";
import { criarClienteAdmin } from "@/lib/supabase/admin";
import { hojeEmSaoPauloISO, somarDiasISO } from "@/lib/datas";
import { DiaDeAtendimentosSobDemanda } from "./DiaDeAtendimentosSobDemanda";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

function primeiraLetraMaiuscula(texto: string): string {
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}

// Mesmo formato "Terça, 15 de setembro" já usado em /reservas (formatarDataExtensa, em
// PainelDeReservas.tsx) — meio-dia UTC ao montar a Date evita virar o dia errado perto da
// virada, já que dataISO aqui é um dia CIVIL de São Paulo, não um instante UTC.
function formatarCabecalhoDoDia(dataISO: string): string {
  const [ano, mes, dia] = dataISO.split("-").map((v) => parseInt(v, 10));
  const formatado = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "UTC",
    weekday: "long",
    day: "2-digit",
    month: "long",
  }).format(new Date(Date.UTC(ano, mes - 1, dia, 12)));
  return primeiraLetraMaiuscula(formatado);
}

const STATUS = ["respondido", "erro", "sem_resposta"] as const;

export default async function AtendimentosPage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams: { status?: string };
}) {
  const admin = criarClienteAdmin();
  const filtroDeStatus = STATUS.find((valor) => valor === searchParams.status);

  // O banco conta e devolve uma linha por dia: baixar as mensagens pra contar aqui cortava em
  // 1.000, e na conta mais movimentada dias inteiros sumiam. O detalhe de um dia só é buscado
  // (/api/atendimentos/dia) quando a pessoa abre o dropdown, ver DiaDeAtendimentosSobDemanda.tsx.
  // "Atendimentos" = pessoas ÚNICAS naquele dia (mesmo critério do card de /contas); uma pessoa
  // pode mandar várias mensagens no mesmo dia.
  const { data, error } = await admin.rpc("chatbot_atendimentos_por_dia", {
    p_account_id: params.id,
    p_status: filtroDeStatus ?? null,
  });
  if (error) throw new Error(`Falha ao buscar os atendimentos por dia: ${error.message}`);
  const dias = (data ?? []) as { dia: string; mensagens: number; pessoas: number }[];

  // Passados 30 dias só ficam as conversas de reserva (1 ano, ver a limpeza em
  // supabase/migracoes/2026-12-25-conversas-de-reserva.sql).
  const inicioDosUltimos30Dias = somarDiasISO(hojeEmSaoPauloISO(), -30);
  const primeiroDiaAntigo = dias.find((d) => d.dia < inicioDosUltimos30Dias)?.dia;

  const filtros: { valor: string | undefined; rotulo: string }[] = [
    { valor: undefined, rotulo: "Todos" },
    { valor: "respondido", rotulo: "Respondido" },
    { valor: "erro", rotulo: "Erro" },
    { valor: "sem_resposta", rotulo: "Sem resposta" },
  ];

  return (
    <div>
      <h2 className="text-xl font-semibold text-neutral-50">Atendimentos</h2>
      <p className="mt-1.5 text-sm text-neutral-400">
        O que os clientes escreveram e o que o bot respondeu, dia por dia. As conversas ficam
        guardadas por 30 dias, e as de reserva por 1 ano. Os números de cada mês ficam pra sempre
        em Relatórios.
      </p>

      <div className="mt-4 flex flex-wrap gap-2">
        {filtros.map((filtro) => {
          const ativo = filtro.valor === filtroDeStatus || (!filtro.valor && !filtroDeStatus);
          const href = filtro.valor
            ? `/contas/${params.id}/atendimentos?status=${filtro.valor}`
            : `/contas/${params.id}/atendimentos`;

          return (
            <a
              key={filtro.rotulo}
              href={href}
              className={`rounded-lg border px-3 py-1.5 text-sm transition ${
                ativo
                  ? "border-indigo-500 bg-indigo-500 text-white shadow-md shadow-indigo-950/40"
                  : "border-white/10 bg-white/[0.03] text-neutral-400 hover:border-white/25 hover:bg-white/10"
              }`}
            >
              {filtro.rotulo}
            </a>
          );
        })}
      </div>

      {dias.length === 0 ? (
        <p className="mt-6 text-sm text-neutral-500">Nenhum atendimento registrado ainda.</p>
      ) : (
        <div className="mt-4 flex flex-col gap-3">
          {dias.map(({ dia, mensagens, pessoas }) => (
            <Fragment key={dia}>
              {dia === primeiroDiaAntigo && (
                <p className="mt-3 text-xs text-neutral-500">Daqui pra trás, só as conversas de reserva.</p>
              )}
              <DiaDeAtendimentosSobDemanda
                contaId={params.id}
                data={dia}
                status={filtroDeStatus}
                cabecalho={
                  <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                    <span className="flex items-center gap-2 text-sm font-medium text-neutral-200">
                      <svg
                        width="16"
                        height="16"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth={2}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        className="shrink-0 text-neutral-500"
                      >
                        <rect x="3" y="4" width="18" height="18" rx="2" />
                        <path d="M16 2v4M8 2v4M3 10h18" />
                      </svg>
                      {formatarCabecalhoDoDia(dia)}
                    </span>
                    <span className="flex items-center gap-2 text-xs text-neutral-400">
                      {/* Largura fixa (não só min-width) nos dois — sem isso, "1 atendimento" e
                          "153 mensagens" empurram o texto pra larguras diferentes em cada linha,
                          e as datas ficam desalinhadas entre um dia e outro. */}
                      <span className="flex w-[104px] items-center justify-center whitespace-nowrap rounded-lg border border-white/10 bg-white/[0.04] px-2 py-1 [backdrop-filter:blur(10px)] [-webkit-backdrop-filter:blur(10px)]">
                        {pessoas} {pessoas === 1 ? "atendimento" : "atendimentos"}
                      </span>
                      <span className="flex w-[104px] items-center justify-center whitespace-nowrap rounded-lg border border-white/10 bg-white/[0.04] px-2 py-1 [backdrop-filter:blur(10px)] [-webkit-backdrop-filter:blur(10px)]">
                        {mensagens} {mensagens === 1 ? "mensagem" : "mensagens"}
                      </span>
                    </span>
                  </div>
                }
              />
            </Fragment>
          ))}
        </div>
      )}
    </div>
  );
}
