import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { criarClienteAdmin } from "@/lib/supabase/admin";
import { resolverAutorDaAcao } from "@/lib/reservasAutor";
import { hojeEmSaoPauloISO, nomeDoDia } from "@/lib/datas";
import { oQueFaltaNaReserva, type NovaReserva } from "@/lib/novaReserva";
import {
  buscarConfig,
  cabeNoLimite,
  casaFechadaNoDia,
  janelaDoDiaDaSemana,
  limiteMaximoDoPeriodo,
  minutosDoDia,
  periodosHabilitadosDaConta,
  prepararConfirmacaoDeReserva,
  resumoCurto,
  sincronizarComPlanilha,
  somaPessoasReservadas,
} from "@/lib/reservas";

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const NAO_SALVOU = "Não deu pra salvar agora. Tente de novo.";

const texto = (valor: unknown, maximo: number) => (typeof valor === "string" ? valor.trim().slice(0, maximo) : "");
const recusar = (mensagem: string, status = 400) => NextResponse.json({ ok: false, mensagem }, { status });

/**
 * Reserva que a equipe inclui na tela de reservas: quem liga ou chega no balcão. Grava pelo mesmo
 * `prepararConfirmacaoDeReserva` do Direct e do link, então conta na lotação, avisa a equipe e vai
 * pra planilha. Dia fechado, fora do horário e lotado não barram: voltam como `avisos`, e a equipe
 * decide. O que ela já viu volta em `avisosVistos`.
 */
export async function POST(request: NextRequest) {
  const admin = criarClienteAdmin();
  const autor = await resolverAutorDaAcao(request, admin);
  if (!autor) return recusar("Sua sessão expirou. Entre de novo pra incluir.", 401);

  const corpo = await request.json().catch(() => null);
  // A equipe só inclui na própria casa, não importa o que venha no pedido.
  const contaId = autor.tipo === "funcionario" ? autor.contaId : texto(corpo?.conta, 36);
  if (!UUID.test(contaId)) return recusar("Escolha o restaurante.");

  try {
    const { data: config, error } = await buscarConfig(admin, contaId);
    if (error) return recusar(NAO_SALVOU, 503);

    const porHorario = config?.reserva_modo === "horario";
    const reserva: NovaReserva = {
      data: texto(corpo?.data, 10),
      periodo: texto(corpo?.periodo, 10),
      pessoas: Number(corpo?.pessoas),
      nome: texto(corpo?.nome, 100),
      whatsapp: texto(corpo?.whatsapp, 30),
    };
    const falta = oQueFaltaNaReserva(reserva, {
      hoje: hojeEmSaoPauloISO(),
      porHorario,
      periodos: periodosHabilitadosDaConta(config),
    });
    if (falta) return recusar(falta);

    const { data, periodo, pessoas } = reserva;
    const limite = limiteMaximoDoPeriodo(config, porHorario ? undefined : periodo);
    const jaReservado =
      typeof limite === "number" ? await somaPessoasReservadas(admin, contaId, data, porHorario ? null : periodo) : 0;
    const lotado = typeof limite === "number" && !cabeNoLimite(jaReservado, pessoas, limite);
    const janela = porHorario ? janelaDoDiaDaSemana(config?.reserva_horarios, data) : null;

    const avisos = [
      casaFechadaNoDia(config, data)
        ? `Esse dia (${nomeDoDia(data)}) está marcado como fechado.`
        : janela && (minutosDoDia(periodo) < minutosDoDia(janela.inicio) || minutosDoDia(periodo) > minutosDoDia(janela.fim))
          ? `Nesse dia as reservas são das ${janela.inicio} às ${janela.fim}.`
          : null,
      lotado ? `Passa da lotação: com essa reserva seriam ${jaReservado + pessoas} pessoas, e o limite é ${limite}.` : null,
    ].filter((aviso): aviso is string => aviso !== null);
    const vistos: unknown[] = Array.isArray(corpo?.avisosVistos) ? corpo.avisosVistos : [];
    if (avisos.some((aviso) => !vistos.includes(aviso))) return NextResponse.json({ ok: false, avisos });

    const chave = texto(corpo?.chave, 36);
    const dados = {
      nome: reserva.nome,
      username: null,
      // `manual:` = sem conversa no Direct. A chave vem do formulário: se a resposta se perder e a
      // pessoa salvar de novo, o banco reconhece o mesmo pedido em vez de duplicar.
      instagram_scoped_id: `manual:${UUID.test(chave) ? chave : crypto.randomUUID()}`,
      data_reserva: data,
      data_reserva_br: data.split("-").reverse().join("/"),
      periodo,
      quantidade_pessoas: pessoas,
      whatsapp: reserva.whatsapp || null,
    };
    const resultado = await prepararConfirmacaoDeReserva(admin, contaId, dados, { acimaDaLotacao: lotado });
    if (resultado.lotado) return NextResponse.json({ ok: false, avisos: ["Acabou de lotar com outra reserva."] });
    if (!resultado.ok) return recusar(NAO_SALVOU, 503);

    const resumo = resumoCurto(dados);
    // Sem `reservaId` é o mesmo pedido chegando de novo: já foi pro log e pra planilha.
    if (resultado.reservaId) {
      const mesmoAssim = avisos.length ? ` (mesmo com o aviso: ${avisos.join(" ")})` : "";
      await Promise.all([
        admin.from("chatbot_reservas_log").insert({
          account_id: contaId,
          reserva_id: resultado.reservaId,
          cliente_nome: reserva.nome,
          autor: autor.autor,
          acao: "criado",
          detalhe: `Reserva incluída — ${resumo}${mesmoAssim}`,
        }),
        sincronizarComPlanilha(admin, resultado.config, resultado.reservaId, dados),
      ]);
    }
    return NextResponse.json({ ok: true, resumo });
  } catch (erro) {
    console.error("Falha ao incluir reserva pelo painel:", erro);
    return recusar(NAO_SALVOU, 500);
  }
}
