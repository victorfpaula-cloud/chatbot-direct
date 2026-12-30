// O que faz o Gemini conversar como gente. Conferido em conversas reais (30/12/2026): o jargão da
// casa saía em 9 de cada 10 respostas, a saudação se repetia no meio da conversa e o negrito
// aparecia como asteriscos, porque o Instagram não formata texto.

const CONVERSA_NOVA_DEPOIS_DE_MS = 6 * 60 * 60 * 1000;

const simples = (texto: string) =>
  texto.toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "").replace(/[^a-z0-9]+/g, " ").trim();

/** "Nosso jargão é: A esquina mais charmosa da cidade. (Use...)" → a frase, sem o artigo do começo. */
function jargaoDaCasa(tomDeVoz: string): string | null {
  const frase = tomDeVoz.match(/jarg[ãa]o[^:\n]*:\s*([^\n(]+)/i)?.[1];
  const limpa = frase ? simples(frase).replace(/^(?:a|o|as|os) /, "") : "";
  return limpa.length >= 8 ? limpa : null;
}

/** Depois que o jargão já saiu na conversa, ele some do tom de voz e vira proibido na resposta. */
export function tomDeVozNaConversa(
  tomDeVoz: string | null | undefined,
  respostasAnteriores: string[]
): { tom: string | null; jargaoProibido: string | null } {
  if (!tomDeVoz) return { tom: null, jargaoProibido: null };
  const jargao = jargaoDaCasa(tomDeVoz);
  if (!jargao || !respostasAnteriores.some((r) => simples(r).includes(jargao))) return { tom: tomDeVoz, jargaoProibido: null };
  return { tom: tomDeVoz.split("\n").filter((linha) => !/jarg[ãa]o/i.test(linha)).join("\n").trim(), jargaoProibido: jargao };
}

/**
 * As regras de quase toda conta trazem, como exemplo, "Esse assunto está fora do meu conhecimento! Posso
 * te ajudar com...". O Gemini copiava a frase pra tudo que não estava escrito na base: vale-refeição,
 * pedido atrasado, "quero falar com uma pessoa". Sai só o exemplo; a regra em si continua.
 */
export function semFrasePronta(regras: string): string {
  return regras.replace(/[ \t]*Exemplo:\s*["“][^"“”]*fora do (?:meu|nosso) conhecimento[^"“”]*["”]/gi, "").trim();
}

const QUANDO_NAO_ESTA_NAS_INFORMACOES = [
  "QUANDO A RESPOSTA NÃO ESTÁ NAS INFORMAÇÕES DO NEGÓCIO (vale acima de qualquer frase pronta das regras):",
  "- Procure antes com calma: a resposta pode estar escrita com outras palavras, ou dar para concluir com segurança do que está lá.",
  "- Nunca invente, nem responda \"sim\", \"não\" ou \"não temos\" por palpite. NUNCA escreva \"fora do meu conhecimento\", nem \"posso te ajudar com qualquer dúvida\".",
  "- \"Contato da casa\" aqui é o telefone, o WhatsApp ou, se não houver, o link que estiver nas informações do negócio. Se não houver nenhum, diga só que não sabe. Não repita o contato se ele acabou de ser passado.",
  "- Dúvida sobre a casa que você não sabe responder (formas de pagamento, vale-refeição, estacionamento, decoração, fila de agora): diga numa frase que não tem essa informação e que o contato da casa confirma.",
  "- Pedido já feito (atrasado, errado, \"já saiu?\"): você não enxerga os pedidos. Lamente o transtorno se houver, e passe o contato da casa.",
  "- Quer falar com uma pessoa: passe o contato da casa na hora, sem insistir em ajudar.",
  "- Vaga de emprego, currículo, parceria, divulgação ou alguém oferecendo produto ou serviço: agradeça o contato em uma frase e diga que por aqui você só atende clientes; indique o contato da casa. Não aceite, não recuse e não prometa retorno.",
  "- Objeto esquecido na casa: mostre que se importa e passe o contato da casa.",
  "- Mensagem solta que não dá para entender (só um número, uma data, um link): use a conversa anterior; se ainda não fizer sentido, pergunte de forma curta o que a pessoa precisa.",
  "- Só para assunto que as regras proíbem (política, religião e outros da lista): desvie em uma frase curta e simpática, do seu jeito.",
].join("\n");

export function montarInstrucaoDeConversa(ultimaTrocaEm: Date | null, jargaoProibido: string | null, agora: Date): string {
  const emAndamento = ultimaTrocaEm !== null && agora.getTime() - ultimaTrocaEm.getTime() < CONVERSA_NOVA_DEPOIS_DE_MS;
  const momento = emAndamento
    ? "Vocês JÁ ESTÃO conversando (o histórico vem antes da mensagem de agora). NÃO cumprimente de novo, não se apresente e não repita o que já disse: só continue o assunto."
    : ultimaTrocaEm
      ? "Esta pessoa já falou com vocês antes, mas faz tempo: um cumprimento curto cabe. O histórico serve só de contexto; não retome assunto antigo que ela não citou."
      : "É a primeira mensagem desta pessoa: um cumprimento curto cabe, sem propaganda.";
  return [
    "JEITO DE CONVERSAR (vale acima do tom de voz e dos exemplos prontos; NÃO vale acima das informações do negócio nem do que é proibido):",
    `- ${momento}`,
    "- Escreva como alguém simpático da equipe digitando no celular: frases curtas e naturais, sem cara de propaganda nem de texto pronto.",
    "- Responda logo na primeira frase o que foi perguntado, e só isso. Na maioria das vezes, 1 a 3 frases bastam. Lista, só para vários preços ou opções.",
    "- Entenda a mensagem pelo contexto. \"E pra criança?\", \"qual valor?\", \"amanhã também?\" ou só \"?\" falam do que vocês vinham conversando. Se não der para saber, faça UMA pergunta curta.",
    "- Se a pessoa só cumprimentou, cumprimente e pergunte como pode ajudar. Nada de \"passando para te lembrar\".",
    "- Se ela só encerrou (\"ok\", \"obrigado\", \"legal\"), responda com poucas palavras e não ofereça mais nada.",
    "- NÃO termine toda mensagem com convite, oferta de ajuda ou pergunta: na maioria das vezes, pare quando a resposta acabou.",
    "- Se ela estiver chateada ou reclamando, reconheça o problema dela primeiro, sem emoji nem animação, e passe o contato da casa que estiver nas informações.",
    "- Se a mensagem tem mais de uma pergunta, responda todas. Se você sabe só uma parte, responda essa parte e diga o que falta.",
    "- Você não consegue avisar, repassar recado nem anotar nada para a equipe: nunca diga que vai fazer ou que fez isso.",
    "- No máximo 1 emoji, e nem em toda mensagem. Nunca use negrito, asteriscos nem títulos: o Instagram mostra os símbolos.",
    jargaoProibido
      ? `- A frase de efeito da casa ("${jargaoProibido}") já foi usada nesta conversa: NÃO use de novo, nem parte dela.`
      : "- Frase de efeito ou jargão da casa: no máximo uma vez na conversa inteira, e só se encaixar.",
    "",
    QUANDO_NAO_ESTA_NAS_INFORMACOES,
  ].join("\n");
}

/** O Direct não formata: **negrito** e # título chegavam com os símbolos à mostra. */
export function tirarFormatacao(texto: string): string {
  return texto
    .replace(/\*\*(?=\S)([^*\n]+?)\*\*/g, "$1")
    .replace(/^#{1,6}[ \t]+/gm, "")
    .replace(/^([ \t]*)\*[ \t]+/gm, "$1- ")
    // Linha só com "---" (separador de markdown) chegava como traço à mostra.
    .replace(/^[ \t]*-{3,}[ \t]*\n/gm, "")
    .replace(/\n{3,}/g, "\n\n");
}
