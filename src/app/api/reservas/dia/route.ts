import { NextRequest, NextResponse } from "next/server";
import { criarClienteAdmin } from "@/lib/supabase/admin";
import { resolverAutorDaAcao } from "@/lib/reservasAutor";

/**
 * Reservas completas de um único dia — usada pelas telas Antigas/Futuras (DiaComCarregamentoSobDemanda.tsx)
 * pra carregar os dados de um dia só quando a pessoa realmente abre o dropdown daquele dia, em vez
 * de a página inteira já vir com todo o intervalo (30 dias antigos ou todas as reservas futuras)
 * carregado de cara.
 *
 * Essa rota só lê parâmetros de uma URL que só existe em tempo de requisição real (a data
 * pedida, a conta), então não tem nada pra "pré-gerar" em build — sem isso o Next.js tenta gerar
 * ela como página estática no build, e nesse momento as variáveis de ambiente do Supabase ainda
 * não estão disponíveis do jeito certo, o que quebra o build (mesmo caso de
 * /api/auth/facebook/start).
 */
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const admin = criarClienteAdmin();
  const autorInfo = await resolverAutorDaAcao(request, admin);
  if (!autorInfo) {
    return NextResponse.json({ erro: "não autenticado" }, { status: 401 });
  }

  const { searchParams } = new URL(request.url);
  const data = searchParams.get("data") ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) {
    return NextResponse.json({ erro: "data inválida" }, { status: 400 });
  }

  // Funcionário só enxerga a própria conta, mesmo que tente passar outra no parâmetro — igual à
  // mesma checagem já feita nas rotas de editar/excluir reserva.
  const contaId = autorInfo.tipo === "funcionario" ? autorInfo.contaId : searchParams.get("conta");
  if (!contaId) {
    return NextResponse.json({ erro: "conta não informada" }, { status: 400 });
  }

  const periodo = searchParams.get("periodo") ?? "todos";
  const busca = searchParams.get("busca")?.trim() ?? "";

  // "todas" (modo "Todos os restaurantes" da tela Antigas/Futuras, ver PainelDeReservas.tsx) — só
  // pro Victor. Funcionário nunca chega aqui com isso: `contaId` acima já vem fixo na própria
  // conta dele quando `autorInfo.tipo === "funcionario"`, nunca lido do parâmetro da URL.
  if (contaId === "todas") {
    if (autorInfo.tipo !== "admin") {
      return NextResponse.json({ erro: "não autorizado" }, { status: 403 });
    }

    const { data: contas } = await admin.from("chatbot_accounts").select("id, page_name");
    const idsDasContas = (contas ?? []).map((c) => c.id);
    const { data: configs } = idsDasContas.length
      ? await admin.from("chatbot_account_settings").select("account_id, reserva_habilitada").in("account_id", idsDasContas)
      : { data: [] };
    const habilitadas = new Set((configs ?? []).filter((c) => c.reserva_habilitada).map((c) => c.account_id));
    const contasHabilitadas = (contas ?? []).filter((c) => habilitadas.has(c.id));
    const nomePorConta = new Map(contasHabilitadas.map((c) => [c.id, c.page_name]));

    let consultaTodas = admin
      .from("chatbot_reservations")
      .select(
        "id, instagram_scoped_id, cliente_nome, cliente_instagram_username, data_reserva, periodo, quantidade_pessoas, whatsapp, confirmado_em, presenca_confirmada, account_id"
      )
      .in("account_id", contasHabilitadas.map((c) => c.id))
      .eq("data_reserva", data)
      .order("periodo", { ascending: true })
      .order("confirmado_em", { ascending: true });

    if (periodo !== "todos") {
      consultaTodas = consultaTodas.eq("periodo", periodo);
    }
    if (busca) {
      const buscaSegura = busca.replace(/[,()]/g, "");
      if (buscaSegura) {
        consultaTodas = consultaTodas.or(
          `cliente_nome.ilike.%${buscaSegura}%,cliente_instagram_username.ilike.%${buscaSegura}%`
        );
      }
    }

    const { data: reservasDeTodas, error: erroDeTodas } = await consultaTodas;
    if (erroDeTodas) {
      return NextResponse.json({ erro: "falha ao buscar reservas" }, { status: 500 });
    }

    const comNomeDaConta = (reservasDeTodas ?? []).map((r) => ({
      ...r,
      contaNome: nomePorConta.get((r as { account_id: string }).account_id) ?? null,
    }));

    return NextResponse.json({ reservas: comNomeDaConta });
  }

  let consulta = admin
    .from("chatbot_reservations")
    .select(
      "id, instagram_scoped_id, cliente_nome, cliente_instagram_username, data_reserva, periodo, quantidade_pessoas, whatsapp, confirmado_em, presenca_confirmada"
    )
    .eq("account_id", contaId)
    .eq("data_reserva", data)
    .order("periodo", { ascending: true })
    .order("confirmado_em", { ascending: true });

  if (periodo !== "todos") {
    consulta = consulta.eq("periodo", periodo);
  }
  if (busca) {
    // Mesmo cuidado da tela: vírgula/parênteses quebram o `.or()` do PostgREST.
    const buscaSegura = busca.replace(/[,()]/g, "");
    if (buscaSegura) {
      consulta = consulta.or(
        `cliente_nome.ilike.%${buscaSegura}%,cliente_instagram_username.ilike.%${buscaSegura}%`
      );
    }
  }

  const { data: reservas, error } = await consulta;
  if (error) {
    return NextResponse.json({ erro: "falha ao buscar reservas" }, { status: 500 });
  }

  return NextResponse.json({ reservas: reservas ?? [] });
}
