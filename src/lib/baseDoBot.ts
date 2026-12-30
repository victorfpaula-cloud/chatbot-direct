// A base do bot separada em campos (chatbot_account_settings.base_ficha). O texto livre de sempre
// (base_conhecimento) continua valendo e entra por último, como "Outras informações": conta que nunca
// preencheu os campos recebe exatamente o mesmo texto de antes.

export type CampoDaBase = {
  chave: string;
  titulo: string;
  dica: string;
  exemplo: string;
  linhas: number;
  /** Falta dele aparece no aviso "ainda falta preencher". */
  essencial?: boolean;
  /** Como o título vai para o bot, quando precisa dizer mais que o título da tela. */
  paraOBot?: string;
};
export type FichaDaBase = Record<string, string>;

export const GRUPOS_DA_BASE: { titulo: string; campos: CampoDaBase[] }[] = [
  {
    titulo: "Contato e lugar",
    campos: [
      { chave: "contato", titulo: "Telefone e WhatsApp", essencial: true, linhas: 3, dica: "É para cá que o bot manda quem ele não consegue atender.", exemplo: "WhatsApp: (17) 90000-0000\nTelefone: (17) 3000-0000", paraOBot: "Contato da casa (telefone e WhatsApp)" },
      { chave: "endereco", titulo: "Endereço", essencial: true, linhas: 3, dica: "Rua, número, bairro, cidade e um ponto de referência.", exemplo: "Av. Central, 100, Centro, Bebedouro/SP. Em frente à praça." },
    ],
  },
  {
    titulo: "Quando abre",
    campos: [
      { chave: "horario", titulo: "Horário normal", essencial: true, linhas: 5, dica: "Um dia por linha. Escreva também os dias em que não abre.", exemplo: "Segunda: fechado\nTerça a sexta: 18h às 23h\nSábado e domingo: 11h às 15h e 18h às 23h", paraOBot: "Horário de funcionamento" },
      { chave: "datas_especiais", titulo: "Feriados e datas especiais", linhas: 5, dica: "Vale mais que o horário normal. Escreva a data completa.", exemplo: "24/12/2026: aberto até 17h\n25/12/2026: fechado", paraOBot: "Feriados e datas especiais (vale mais que o horário normal)" },
    ],
  },
  {
    titulo: "Pedidos",
    campos: [
      { chave: "pedidos", titulo: "Pedidos e entrega", essencial: true, linhas: 6, dica: "Link de pedidos, onde entrega e quanto demora.", exemplo: "Pedidos: https://...\nEntrega em toda a cidade, em cerca de 50 minutos.\nTambém no iFood." },
      { chave: "encomendas", titulo: "Encomendas e eventos", linhas: 4, dica: "Com quanto tempo de antecedência, como pedir, festas e grupos.", exemplo: "Bolos: pedir com 2 dias de antecedência, pelo WhatsApp." },
    ],
  },
  {
    titulo: "Cardápio e pagamento",
    campos: [
      { chave: "cardapio", titulo: "Cardápio", essencial: true, linhas: 12, dica: "Um prato por linha, com o que vem nele. Conte também o que tem de bebida.", exemplo: "Costela no bafo: com arroz, mandioca e vinagrete. Serve 4 pessoas.\nFilé à parmegiana: com arroz e fritas. Serve 2 pessoas." },
      { chave: "precos", titulo: "Preços e promoções", essencial: true, linhas: 6, dica: "Se não quiser passar preço no Direct, escreva onde a pessoa consulta.", exemplo: "Rodízio: R$ 99 por pessoa\nCrianças de 5 a 10 anos: R$ 50\nTerça: chope em dobro até 20h" },
      { chave: "pagamento", titulo: "Formas de pagamento", essencial: true, linhas: 6, dica: "Pix, cartão, vale-refeição, vale-alimentação e taxa de serviço. É uma das dúvidas mais comuns.", exemplo: "Pix, débito, crédito e dinheiro.\nVale-refeição: Alelo e Sodexo.\nNão aceitamos vale-alimentação." },
    ],
  },
  {
    titulo: "Sobre a casa",
    campos: [
      { chave: "estrutura", titulo: "Estrutura", essencial: true, linhas: 5, dica: "Estacionamento, espaço para crianças, área coberta, acessibilidade, se aceita animais.", exemplo: "Estacionamento próprio gratuito.\nTem cadeirão e espaço kids.\nPets só na área externa." },
      { chave: "sobre", titulo: "História e destaque", linhas: 5, dica: "O que faz a casa ser especial e o que o bot deve indicar primeiro.", exemplo: "Desde 2005, famosa pela costela no bafo. Indique sempre a costela primeiro.", paraOBot: "Sobre a casa e o que indicar" },
      { chave: "duvidas", titulo: "Dúvidas já respondidas", linhas: 8, dica: "O que você ensina na tela Dúvidas entra aqui.", exemplo: "Pergunta: Vocês escrevem mensagem no prato?\nResposta: Sim, é só avisar o garçom.", paraOBot: "Dúvidas já respondidas pela casa (algumas respostas são orientações para você, como \"mande para o WhatsApp\": cumpra com as suas palavras, passando o número ou link que está nestas informações, e nunca copie a orientação para o cliente)" },
    ],
  },
];

export const CAMPOS_DA_BASE = GRUPOS_DA_BASE.flatMap((g) => g.campos);
const LIMITE_POR_CAMPO = 20_000;

/** Fica só com os campos que existem, como texto limpo. Campo vazio sai. */
export function limparFicha(entrada: unknown): FichaDaBase {
  if (!entrada || typeof entrada !== "object" || Array.isArray(entrada)) return {};
  const ficha: FichaDaBase = {};
  for (const { chave } of CAMPOS_DA_BASE) {
    const valor = (entrada as Record<string, unknown>)[chave];
    const texto = typeof valor === "string" ? valor.replace(/\r\n/g, "\n").trim().slice(0, LIMITE_POR_CAMPO) : "";
    if (texto) ficha[chave] = texto;
  }
  return ficha;
}

export function fichaDoFormulario(formulario: FormData): FichaDaBase {
  return limparFicha(Object.fromEntries(CAMPOS_DA_BASE.map(({ chave }) => [chave, formulario.get(`ficha_${chave}`)?.toString() ?? ""])));
}

/** O que o bot recebe como "Informações sobre o negócio". */
export function montarTextoDaBase(fichaBruta: unknown, outras: string | null | undefined): string {
  const ficha = limparFicha(fichaBruta);
  const partes = CAMPOS_DA_BASE.filter(({ chave }) => ficha[chave]).map((c) => `## ${c.paraOBot ?? c.titulo}\n${ficha[c.chave]}`);
  const livre = outras?.trim() ? outras : "";
  if (partes.length === 0) return livre;
  if (livre) partes.push(`## Outras informações\n${livre}`);
  return partes.join("\n\n");
}

export function camposQueFaltam(ficha: FichaDaBase): CampoDaBase[] {
  return CAMPOS_DA_BASE.filter((c) => c.essencial && !ficha[c.chave]);
}

export function juntarDuvida(duvidas: string | undefined, pergunta: string, resposta: string): string {
  const nova = `Pergunta: ${pergunta.replace(/\s+/g, " ").trim()}\nResposta: ${resposta.trim()}`;
  return duvidas?.trim() ? `${duvidas.trim()}\n\n${nova}` : nova;
}

/**
 * Salvar a tela Base só vale para o campo que foi mexido nela. O que mudou no banco com a tela aberta
 * (dúvida ensinada, resposta do dono aprovada) continua, em vez de voltar ao texto de antes.
 */
export function juntarEdicao(salva: FichaDaBase, naAbertura: FichaDaBase, noBanco: FichaDaBase): FichaDaBase {
  const ficha: FichaDaBase = {};
  for (const { chave } of CAMPOS_DA_BASE) {
    const [nova = "", antes = "", banco = ""] = [salva[chave], naAbertura[chave], noBanco[chave]];
    let texto = nova === antes ? banco : nova;
    if (nova !== antes && banco !== antes && banco.startsWith(antes)) {
      const entrou = banco.slice(antes.length).trim();
      if (entrou && !nova.includes(entrou)) texto = [nova, entrou].filter(Boolean).join("\n\n");
    }
    if (texto) ficha[chave] = texto;
  }
  return ficha;
}

// ---------- o que o bot não soube responder ----------

/** Trechos procurados no banco; `naoSoubeResponder` confere de novo, sem depender de maiúsculas. */
export const TRECHOS_DE_NAO_SEI = [
  "fora do meu conhecimento", "não tenho essa informa", "não tenho a informa", "não tenho informa", "não possuo essa informa",
  "não tenho esse dado", "não tenho essa resposta", "informação eu não tenho", "não sei te ", "não sei dizer", "não sei informar",
];
export function naoSoubeResponder(resposta: string | null | undefined): boolean {
  const texto = (resposta ?? "").toLowerCase();
  return TRECHOS_DE_NAO_SEI.some((t) => texto.includes(t));
}

const simples = (t: string) => t.toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "").replace(/[^a-z0-9]+/g, " ").trim();
export type Cliente = { nome: string | null; username: string | null };
export type DuvidaAberta = { ids: string[]; pergunta: string; resposta: string; ultimaEm: string; clientes: Cliente[] };
type LinhaComCliente = { cliente_nome?: string | null; cliente_username?: string | null };

/** Quem perguntou, uma vez cada. Só para o painel: nunca vai para o link do dono nem para o Gemini. */
export function clientesSemRepetir(linhas: LinhaComCliente[]): Cliente[] {
  const vistos = new Map<string, Cliente>();
  for (const l of linhas) {
    const cliente = { nome: l.cliente_nome?.trim() || null, username: l.cliente_username?.trim().replace(/^@/, "") || null };
    const chave = cliente.username ?? cliente.nome;
    if (chave && !vistos.has(chave)) vistos.set(chave, cliente);
  }
  return [...vistos.values()];
}

/** Junta perguntas iguais e tira o que não é pergunta de verdade (botão, link, número solto). */
export function agruparDuvidas(linhas: ({ id: string; mensagem_recebida: string | null; resposta_enviada: string | null; criado_em: string } & LinhaComCliente)[]): DuvidaAberta[] {
  const grupos = new Map<string, DuvidaAberta>();
  const linhasDoGrupo = new Map<string, LinhaComCliente[]>();
  for (const l of linhas) {
    const pergunta = (l.mensagem_recebida ?? "").trim();
    const chave = simples(pergunta.replace(/https?:\/\/\S+/g, ""));
    if (pergunta.startsWith("[botão]") || !/[a-z]{3}/.test(chave) || !naoSoubeResponder(l.resposta_enviada)) continue;
    linhasDoGrupo.set(chave, [...(linhasDoGrupo.get(chave) ?? []), l]);
    const grupo = grupos.get(chave);
    if (grupo) grupo.ids.push(l.id);
    else grupos.set(chave, { ids: [l.id], pergunta, resposta: l.resposta_enviada!, ultimaEm: l.criado_em, clientes: [] });
  }
  return [...grupos].map(([chave, g]) => ({ ...g, clientes: clientesSemRepetir(linhasDoGrupo.get(chave)!) }));
}

// ---------- conta nova já nasce com jeito e regras ----------

export const TOM_PADRAO =
  "Simpático, próximo e direto, como alguém da equipe que conhece bem a casa. Trata a pessoa por \"você\", fala simples e sem formalidade, e não força a venda.";
export const REGRAS_PADRAO = `- Não invente produtos, preços, horários ou promoções que não estejam nas informações.
- Não anote pedidos: mande o link ou o contato de pedidos.
- Não fale de política, religião, concorrentes, notícias nem de assuntos pessoais do cliente. Desvie com simpatia.
- Não prometa desconto, brinde, prazo ou retorno da equipe.
- Não responda nada quando a pessoa só reagir com emoji.`;
