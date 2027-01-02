import { NextResponse } from "next/server";
import { criarClienteAdmin } from "@/lib/supabase/admin";
import { validarChave } from "@/lib/agente/chaves";
import { FERRAMENTAS, resumirArgumentos } from "@/lib/agente/ferramentas";

// MCP "Muse" do Chatbot Direct: JSON-RPC sobre HTTP (stateless). Chave de acesso em
// Authorization: Bearer cd_... (ou x-api-key). Chave "leitura" só enxerga as ferramentas de
// leitura; "total" enxerga também as de escrita. Excluir conta NÃO existe aqui — de propósito.
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const VERSOES = ["2025-06-18", "2025-03-26", "2024-11-05"];
const INSTRUCOES =
  "Chatbot Direct / AutoMesa (bots de Instagram Direct e reservas dos restaurantes). Você tem acesso livre a tudo, " +
  "exceto excluir conta, que não existe aqui. Comece por resumo_geral ou listar_contas. " +
  "Fechamentos: marque reserva_dias_fechados (dias da semana) e reserva_datas_bloqueadas (datas); o bot passa a dizer que está fechado, " +
  "acima da base de conhecimento, em qualquer conta, mesmo sem Reserva ligada, e avisa sozinho quando hoje ou amanhã não abre. Horário especial por data: escreva em base_ficha.datas_especiais. " +
  "As datas de fim de ano já estão configuradas conta por conta: só mude se o administrador pedir. " +
  "Antes de criar ou mudar reserva, confira ver_vagas: criar_reserva não barra lotação. Ela já avisa a equipe, soma no total e vai para a planilha. " +
  "A equipe inclui quem liga ou chega no balcão pelo botão + Reserva da tela de reservas: conta na lotação, avisa se passar do limite ou se o dia estiver fechado, e fica no log. " +
  "Reserva excluída por engano volta com restaurar_reserva. atualizar_configuracoes altera só os campos enviados e devolve os valores anteriores. " +
  "Histórico: as conversas ficam 30 dias e as de reserva 1 ano (listar_atendimentos); os números de cada mês ficam para sempre (ver_resumo_mensal). " +
  "" +
  "O bot divide sozinho respostas longas. Ele ouve áudio (vira texto e pode até abrir uma reserva), olha foto e agradece marcação em story " +
  "(midia_direct_habilitada); vídeo, figurinha e post compartilhado ficam sem resposta. Mensagem que falha é tentada de novo sozinha (ver_mensagens_na_fila). " +
  "A reserva pelo Direct começa com a palavra-chave (mesmo escrita errado, tipo 'resevar') ou com um pedido de mesa ('queria uma mesa', 'mesa para 4'); se alguém da equipe estiver na conversa, só com a palavra-chave certa. " +
  "O jeito de conversar já vem embutido em todas as contas: resposta curta, sem cumprimentar de novo no meio da conversa, sem negrito e com o jargão da casa no máximo uma vez por conversa (escreva no tom_de_voz como 'Nosso jargão é: ...'). Não precisa repetir isso nas regras da conta. Também já vem embutido o que fazer quando falta uma informação (diz que não sabe e passa o contato da casa): não escreva nas regras frases prontas como 'está fora do meu conhecimento'. " +
  "A base do bot fica em campos (base_ficha: contato, horario, pagamento, cardapio e outros), e base_conhecimento guarda só o que não couber neles: não repita nos dois. Campo vazio é o que mais faz o bot responder que não sabe. " +
  "Veja listar_duvidas e ensine com ensinar_resposta, ou mande para o dono com preparar_duvidas_para_o_dono: ele responde pelo link, o texto é revisado sozinho e só entra na base com aprovação (ver_duvidas_do_dono, aprovar_respostas_do_dono). Cliente novo: criar_link_cadastro gera o link que o dono preenche; o administrador confere, testa a conversa e passa para a conta no painel. " +
  "Franquia é um grupo de contas da mesma marca (listar_franquias, salvar_franquia): cada unidade continua sendo uma conta inteira, com bot e reserva próprios. Os números da franquia e de cada unidade, com assuntos mais perguntados, estão em ver_painel_franquia; os de uma conta qualquer, em ver_painel_conta (a tela é a aba Painel, a primeira ao abrir a conta). " +
  "Na reserva pelo Direct o bot entende dia, período ou horário, pessoas e WhatsApp escritos de uma vez, em qualquer ordem, repete o que anotou e confere data a mais de 30 dias. " +
  "Dia que deixa dúvida ('sábado' escrito num sábado, 'sexta que vem') vira uma pergunta com as duas datas em botão. " +
  "Pergunta no meio da reserva é respondida pelo Gemini com a base de conhecimento, e o bot segue de onde parou: preço, regra de pagamento e lugar de mesa precisam estar lá. " +
  "Reserva já feita: pelo Direct a própria pessoa muda o número de pessoas (escrevendo 'alterar reserva'; fica no log como 'editado', por 'Cliente, pelo Direct') ou cancela (escrevendo 'cancelar reserva' ou só 'cancelar'). " +
  "O bot mostra a reserva e só cancela depois do botão 'Sim, cancelar': o lugar fica livre na hora, a equipe recebe aviso no celular, fica no log como 'cancelado' e a cópia volta com restaurar_reserva. " +
  "Mudar o dia é fazer outra e cancelar a antiga. Quem não tem reserva feita pelo Direct (link, telefone) cancela com a equipe. " +
  "Reserva pelo Direct e pelo link nunca passa da lotação. Dia lotado: o bot oferece lista de espera (ver_lista_espera, reserva_lista_espera_habilitada) e, " +
  "quando abre lugar, chama a pessoa no Direct; se já passou de 24h da última mensagem dela, o status vira 'equipe' e alguém precisa chamar no WhatsApp. " +
  "Quem para no meio da reserva recebe um lembrete só (reserva_recuperacao_habilitada; resultado em ver_reservas_recuperadas).";

type Chave = { id: string; nome: string; escopo: "leitura" | "total" };

function rpcErro(id: unknown, code: number, message: string) {
  return { jsonrpc: "2.0", id: id ?? null, error: { code, message } };
}

async function tratar(msg: any, chave: Chave) {
  const { id, method, params } = msg ?? {};
  if (typeof method !== "string") return rpcErro(id, -32600, "Requisição inválida");
  if (id === undefined) return null; // notificação (ex.: notifications/initialized)
  switch (method) {
    case "initialize": {
      const pedida = params?.protocolVersion;
      return { jsonrpc: "2.0", id, result: {
        protocolVersion: VERSOES.includes(pedida) ? pedida : VERSOES[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "chatbot-direct", version: "1.10.0" },
        instructions: INSTRUCOES,
      } };
    }
    case "ping": return { jsonrpc: "2.0", id, result: {} };
    case "tools/list": {
      const visiveis = FERRAMENTAS.filter((f) => !f.escrita || chave.escopo === "total");
      return { jsonrpc: "2.0", id, result: { tools: visiveis.map((f) => ({
        name: f.name, description: f.description, inputSchema: f.inputSchema,
        annotations: { readOnlyHint: !f.escrita },
      })) } };
    }
    case "tools/call": {
      const f = FERRAMENTAS.find((x) => x.name === params?.name);
      if (!f) return rpcErro(id, -32602, `Ferramenta desconhecida: ${params?.name}`);
      if (f.escrita && chave.escopo !== "total") return rpcErro(id, -32602, "Esta chave é só de leitura.");
      const admin = criarClienteAdmin();
      const args = params?.arguments ?? {};
      let okExec = true;
      let texto: string;
      try {
        texto = JSON.stringify(await f.executar(admin, args), null, 2);
      } catch (e) {
        okExec = false;
        texto = `Erro: ${e instanceof Error ? e.message : (e as { message?: string } | null)?.message ?? String(e)}`;
      }
      // Histórico (aba "Acesso para agentes"): só chamadas que mudam dados, e erros.
      if (f.escrita || !okExec) {
        const resumo = resumirArgumentos(args);
        await admin.from("chatbot_agent_log").insert({ key_id: chave.id, chave_nome: chave.nome, ferramenta: f.name, resumo, ok: okExec });
      }
      return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: texto.slice(0, 200_000) }], isError: !okExec } };
    }
    default: return rpcErro(id, -32601, `Método não suportado: ${method}`);
  }
}

export async function POST(req: Request) {
  const chave = await validarChave(req);
  if (!chave) {
    return NextResponse.json({ error: "Chave inválida ou revogada." }, { status: 401, headers: { "WWW-Authenticate": "Bearer" } });
  }
  const corpo = await req.json().catch(() => null);
  if (!corpo) return NextResponse.json(rpcErro(null, -32700, "JSON inválido"), { status: 400 });
  if (Array.isArray(corpo)) {
    const respostas = [];
    for (const m of corpo.slice(0, 20)) {
      const r = await tratar(m, chave);
      if (r) respostas.push(r);
    }
    return respostas.length ? NextResponse.json(respostas) : new NextResponse(null, { status: 202 });
  }
  const r = await tratar(corpo, chave);
  return r ? NextResponse.json(r) : new NextResponse(null, { status: 202 });
}

export async function GET() {
  return NextResponse.json({ error: "Use POST (MCP sobre HTTP)." }, { status: 405, headers: { Allow: "POST" } });
}
