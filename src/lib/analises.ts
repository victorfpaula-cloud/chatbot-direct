import { somarDiasISO } from "@/lib/datas";
import { ASSUNTOS, ASSUNTO_DE, foraDoHorario, montarColunas, taxaDeResposta, tempoMedio, type Painel } from "@/lib/franquia";

// Tudo aqui sai de contagens (RPC chatbot_analises_do_painel): nenhum nome, @ ou mensagem de cliente.

export type DadosDeAnalise = {
  clientes: { account_id: string; pessoas: number; atendidas: number; marcaram: number; so_midia: number; voltaram: number; reservaram: number; c1: number; c2: number; c4: number; c10: number }[];
  origem: { ia: number; reserva: number; palavra_chave: number; midia: number };
  /** [conta, dia, mensagens] */
  dias: [string, string, number][];
  /** [dia da semana (0 = segunda), hora, mensagens] */
  semana: [number, number, number][];
  /** [conta, assunto, conversas] */
  assuntos: [string, string, number][];
  itens: Record<string, number>;
  rapidez: Record<string, number>;
};

/** As chaves são as de chatbot_itens_da_mensagem. */
const PRODUTOS: Record<string, string> = {
  bolo: "Bolo", torta: "Torta", cheesecake: "Cheesecake", brigadeiro: "Brigadeiro", brownie: "Brownie", cookie: "Cookie", cupcake: "Cupcake", tiramisu: "Tiramisu",
  merengue: "Merengue", pudim: "Pudim", mousse: "Mousse", morango: "Morango", chocolate: "Chocolate", pistache: "Pistache", doces: "Doces", salgados: "Salgados",
  croissant: "Croissant", coxinha: "Coxinha", cafe_da_manha: "Café da manhã", cafe: "Café", sobremesa: "Sobremesa", sorvete: "Sorvete", cesta: "Cesta", panetone: "Panetone",
  rodizio: "Rodízio", sushi: "Sushi", sashimi: "Sashimi", temaki: "Temaki", hot_roll: "Hot roll", combo: "Combo", salmao: "Salmão", camarao: "Camarão", yakisoba: "Yakisoba",
  costela: "Costela", picanha: "Picanha", parmegiana: "Parmegiana", frango: "Frango", risoto: "Risoto", massas: "Massas", pizza: "Pizza", hamburguer: "Hambúrguer",
  batata: "Batata", porcao: "Porção", marmita: "Marmita", chopp: "Chopp", vinho: "Vinho", drinks: "Drinks",
};
const TEMAS: Record<string, string> = {
  natal: "Natal", ano_novo: "Ano Novo", pascoa: "Páscoa", maes: "Dia das Mães", pais: "Dia dos Pais", namorados: "Dia dos Namorados",
  parcerias: "Parceria e divulgação", franquia: "Franquia", restricoes: "Sem açúcar, glúten ou lactose", criancas: "Crianças", pet: "Animais de estimação",
  estacionamento: "Estacionamento", musica: "Música ao vivo", presente: "Presentes",
};
const DATAS = ["natal", "ano_novo", "pascoa", "maes", "pais", "namorados"];

/** Quanto a equipe levaria para ler e responder cada mensagem. */
export const MINUTOS_POR_ATENDIMENTO = 3;

export const DIAS_DA_SEMANA = ["Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado", "Domingo"];

export type Aba = "resumo" | "clientes" | "assuntos" | "respostas" | "unidades";
export type Visual =
  | { tipo: "parte"; valor: number }
  | { tipo: "variacao"; valor: number }
  | { tipo: "numero"; valor: number }
  | { tipo: "colunas"; valores: number[]; destaque: number[] }
  | { tipo: "barras"; itens: { nome: string; valor: number; texto: string }[] };
export type Leitura = { chave: string; titulo: string; texto: string; aba: Aba; visual: Visual; peso: number };

type Contagem = { chave: string; rotulo: string; total: number };
export type Analise = {
  /** escreveram: quem mandou algo que dá para responder (fora quem só mandou foto, áudio ou reação). */
  clientes: { pessoas: number; escreveram: number; atendidas: number; marcaram: number; voltaram: number; reservaram: number; tamanhos: { rotulo: string; total: number }[] };
  /** Conversa por conversa só existe por 30 dias: nos períodos maiores, "clientes" mostra os últimos 30. */
  clientesSo30Dias: boolean;
  semana: number[][];
  /** Média de mensagens de cada dia da semana; null com menos de duas semanas de dados. */
  mediaPorDiaDaSemana: number[] | null;
  /** As três horas seguidas com mais mensagens. */
  faixaDePico: { de: number; ate: number; parte: number } | null;
  produtos: Contagem[];
  temas: Contagem[];
  rapidez: { rotulo: string; total: number }[];
  origem: { rotulo: string; total: number }[];
  horasPoupadas: number;
  /** Variação em % de cada assunto sobre o período anterior, quando ele foi medido inteiro. */
  tendencia: Record<string, number>;
  unidades: { id: string; nome: string; serie: number[]; assuntos: { chave: string; rotulo: string; parte: number; diferenca: number }[] }[];
};

const n = (v: number) => v.toLocaleString("pt-BR");
const qtd = (v: number, um: string, varios: string) => `${n(v)} ${v === 1 ? um : varios}`;
const pct = (parte: number, todo: number) => (todo > 0 ? Math.round((parte / todo) * 100) : 0);
const soma = (l: number[]) => l.reduce((a, b) => a + b, 0);
const contar = (itens: Record<string, number>, nomes: Record<string, string>): Contagem[] =>
  Object.entries(itens).filter(([k, t]) => nomes[k] && t > 0).map(([chave, total]) => ({ chave, rotulo: nomes[chave], total })).sort((a, b) => b.total - a.total || a.rotulo.localeCompare(b.rotulo, "pt-BR"));

export function montarAnalise(d: DadosDeAnalise, p: Painel, assuntosAntes: Record<string, number> | null): Analise {
  const cliente = (k: "pessoas" | "atendidas" | "marcaram" | "so_midia" | "voltaram" | "reservaram" | "c1" | "c2" | "c4" | "c10") => soma(d.clientes.map((c) => c[k]));
  const semana = DIAS_DA_SEMANA.map(() => Array<number>(24).fill(0));
  for (const [dia, hora, total] of d.semana) semana[dia][hora] = total;

  // Cada dia da semana dividido por quantas vezes ele caiu no período, para uma segunda a mais não pesar.
  const inicio = p.primeiroDetalhe && p.primeiroDetalhe > p.de ? p.primeiroDetalhe : p.de;
  const vezes = Array<number>(7).fill(0);
  for (let dia = inicio; dia <= p.ate; dia = somarDiasISO(dia, 1)) vezes[(new Date(`${dia}T12:00:00Z`).getUTCDay() + 6) % 7]++;
  const mediaPorDiaDaSemana = Math.min(...vezes) >= 2 ? semana.map((h, i) => soma(h) / vezes[i]) : null;

  const totalHoras = soma(p.horas);
  const janelas = Array.from({ length: 22 }, (_, h) => soma(p.horas.slice(h, h + 3)));
  const melhor = janelas.indexOf(Math.max(...janelas));

  const porUnidade = new Map<string, Map<string, number>>();
  const rede = new Map<string, number>();
  for (const [conta, chave, total] of d.assuntos) {
    if (!ASSUNTOS[chave]) continue;
    porUnidade.set(conta, (porUnidade.get(conta) ?? new Map()).set(chave, total));
    rede.set(chave, (rede.get(chave) ?? 0) + total);
  }
  const totalDaRede = soma([...rede.values()]);

  return {
    clientes: {
      pessoas: cliente("pessoas"), escreveram: cliente("pessoas") - cliente("so_midia"), atendidas: cliente("atendidas"), marcaram: cliente("marcaram"), voltaram: cliente("voltaram"), reservaram: cliente("reservaram"),
      tamanhos: [{ rotulo: "1 mensagem", total: cliente("c1") }, { rotulo: "2 ou 3", total: cliente("c2") }, { rotulo: "4 a 9", total: cliente("c4") }, { rotulo: "10 ou mais", total: cliente("c10") }],
    },
    clientesSo30Dias: p.periodo === "3m" || p.periodo === "12m",
    semana,
    mediaPorDiaDaSemana,
    faixaDePico: totalHoras > 0 ? { de: melhor, ate: melhor + 3, parte: pct(janelas[melhor], totalHoras) } : null,
    produtos: contar(d.itens, PRODUTOS),
    temas: contar(d.itens, TEMAS),
    rapidez: [["ate10", "Até 10 segundos"], ["ate20", "De 11 a 20 segundos"], ["ate60", "De 21 segundos a 1 minuto"], ["mais", "Mais de 1 minuto"]].map(([k, rotulo]) => ({ rotulo, total: d.rapidez[k] ?? 0 })),
    origem: [{ rotulo: "Inteligência artificial", total: d.origem.ia }, { rotulo: "Passo a passo da reserva", total: d.origem.reserva }, { rotulo: "Palavra-chave", total: d.origem.palavra_chave }, { rotulo: "Foto, áudio ou Story", total: d.origem.midia }]
      .filter((o) => o.total > 0).sort((a, b) => b.total - a.total),
    // Cada mensagem que o bot respondeu conta como um atendimento.
    horasPoupadas: Math.round((p.total.respondidas * MINUTOS_POR_ATENDIMENTO) / 60),
    tendencia: assuntosAntes ? Object.fromEntries(p.assuntos.filter((a) => (assuntosAntes[a.chave] ?? 0) >= 5).map((a) => [a.chave, Math.round(((a.total - assuntosAntes[a.chave]) / assuntosAntes[a.chave]) * 100)])) : {},
    unidades: p.porUnidade.map((u) => {
      const dela = [...(porUnidade.get(u.id) ?? [])];
      const totalDela = soma(dela.map(([, t]) => t));
      return {
        id: u.id, nome: u.nome,
        serie: montarColunas(d.dias.filter(([c]) => c === u.id).map(([, dia, mensagens]) => ({ dia, mensagens, respondidas: 0, reservas: 0 })), p.de, p.ate, p.periodo).map((c) => c.mensagens),
        assuntos: dela.map(([chave, t]) => ({ chave, rotulo: ASSUNTOS[chave], parte: pct(t, totalDela), diferenca: pct(t, totalDela) - pct(rede.get(chave) ?? 0, totalDaRede) })).sort((a, b) => b.parte - a.parte),
      };
    }),
  };
}

const juntar = (l: string[]) => (l.length < 2 ? l.join("") : `${l.slice(0, -1).join(", ")} e ${l[l.length - 1]}`);
const minusculo = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

/** As análises escritas, da mais importante para a menos. Cada uma só aparece com dado suficiente para ser verdade. */
export function escreverLeituras(p: Painel, a: Analise): Leitura[] {
  const t = p.total;
  const l: Leitura[] = [];
  const por = (x: Leitura) => void l.push(x);

  if (p.antes && p.antes.mensagens >= 20) {
    const v = Math.round(((t.mensagens - p.antes.mensagens) / p.antes.mensagens) * 100);
    if (Math.abs(v) >= 15) por({ chave: "movimento", peso: 90, aba: "clientes", visual: { tipo: "variacao", valor: v }, titulo: v > 0 ? `O movimento cresceu ${v}%` : `O movimento caiu ${-v}%`, texto: `Foram ${n(t.mensagens)} mensagens, contra ${n(p.antes.mensagens)} no período anterior.` });
  }

  const reclamacoes = p.assuntos.find((x) => x.chave === "reclamacoes")?.total ?? 0;
  if (reclamacoes >= 3) por({ chave: "reclamacoes", peso: 95, aba: "assuntos", visual: { tipo: "numero", valor: reclamacoes }, titulo: "Conversas com atraso ou reclamação", texto: "Clientes que falaram de demora, erro no pedido ou insatisfação no período." });

  if (a.mediaPorDiaDaSemana && t.mensagens >= 40) {
    const m = a.mediaPorDiaDaSemana, geral = soma(m) / 7;
    const cheio = m.indexOf(Math.max(...m)), calmo = m.indexOf(Math.min(...m));
    const acima = Math.round((m[cheio] / geral - 1) * 100);
    if (acima >= 20) por({ chave: "dia", peso: 70, aba: "clientes", visual: { tipo: "colunas", valores: m, destaque: [cheio] }, titulo: `${DIAS_DA_SEMANA[cheio]} é o dia mais cheio`, texto: `Chegam ${acima}% mais mensagens do que num dia comum. O dia mais calmo é ${minusculo(DIAS_DA_SEMANA[calmo])}.` });
  }

  if (a.faixaDePico && t.mensagens >= 40 && a.faixaDePico.parte >= 20) {
    const { de, ate, parte } = a.faixaDePico;
    por({ chave: "pico", peso: 62, aba: "clientes", visual: { tipo: "colunas", valores: p.horas, destaque: [de, de + 1, de + 2] }, titulo: `${parte}% das mensagens chegam das ${de}h às ${ate % 24}h`, texto: `Foram ${n(soma(p.horas.slice(de, ate)))} mensagens nessas três horas, somando os dias do período.` });
  }

  const fora = foraDoHorario(t);
  if (fora !== null && fora >= 20 && t.respondidas_det >= 20) por({ chave: "fora", peso: 78, aba: "respostas", visual: { tipo: "parte", valor: fora }, titulo: `${fora}% das respostas saíram fora do horário comercial`, texto: `Foram ${n(t.respondidas_fora)} mensagens respondidas à noite, cedo ou no fim de semana.` });

  const primeiro = p.assuntos[0];
  if (primeiro && primeiro.total >= 8) {
    const tudo = soma(p.assuntos.map((x) => x.total));
    por({ chave: "assunto", peso: 66, aba: "assuntos", visual: { tipo: "barras", itens: p.assuntos.slice(0, 3).map((x) => ({ nome: ASSUNTO_DE[x.chave], valor: x.total, texto: n(x.total) })) }, titulo: `${ASSUNTO_DE[primeiro.chave]} puxa a conversa`, texto: `${pct(primeiro.total, tudo)}% dos assuntos do período.${p.assuntos[1] ? ` Logo depois vem ${minusculo(p.assuntos[1].rotulo)}.` : ""}` });
  }
  const subiu = p.assuntos.filter((x) => x.total >= 8 && (a.tendencia[x.chave] ?? 0) >= 30).sort((x, y) => a.tendencia[y.chave] - a.tendencia[x.chave])[0];
  if (subiu) por({ chave: "subiu", peso: 74, aba: "assuntos", visual: { tipo: "variacao", valor: a.tendencia[subiu.chave] }, titulo: `${ASSUNTO_DE[subiu.chave]} está em alta`, texto: `O assunto apareceu em ${n(subiu.total)} conversas, ${a.tendencia[subiu.chave]}% a mais que no período anterior.` });

  // Onde uma unidade foge do padrão da rede.
  if (p.porUnidade.length > 1) {
    const comVolume = new Set(p.porUnidade.filter((u) => u.numeros.pessoas >= 20).map((u) => u.id));
    const desvio = a.unidades.filter((u) => comVolume.has(u.id)).flatMap((u) => u.assuntos.map((x) => ({ ...x, unidade: u.nome }))).filter((x) => x.diferenca >= 7 && x.parte >= 15).sort((x, y) => y.diferenca - x.diferenca)[0];
    if (desvio) {
      const rede = desvio.parte - desvio.diferenca;
      por({ chave: "desvio", peso: 86, aba: "unidades", visual: { tipo: "barras", itens: [{ nome: desvio.unidade, valor: desvio.parte, texto: `${desvio.parte}%` }, { nome: "Rede", valor: rede, texto: `${rede}%` }] }, titulo: `${desvio.unidade} pergunta mais sobre ${minusculo(ASSUNTO_DE[desvio.chave])}`, texto: `É ${desvio.parte}% dos assuntos de lá, contra ${rede}% na rede.` });
    }
    const tempos = p.porUnidade.filter((u) => u.numeros.tempo_qtd >= 20).map((u) => ({ nome: u.nome, valor: tempoMedio(u.numeros)! })).sort((x, y) => x.valor - y.valor);
    const rapida = tempos[0], lenta = tempos[tempos.length - 1];
    if (tempos.length > 1 && lenta.valor - rapida.valor >= 4) por({ chave: "tempos", peso: 48, aba: "unidades", visual: { tipo: "barras", itens: [rapida, lenta].map((x) => ({ ...x, texto: `${x.valor} s` })) }, titulo: `${rapida.nome} responde mais rápido`, texto: `${rapida.valor} segundos em média, contra ${lenta.valor} em ${lenta.nome}.` });
  }

  const [p1, ...outros] = a.produtos;
  if (p1 && p1.total >= 5) por({ chave: "produto", peso: 80, aba: "assuntos", visual: { tipo: "barras", itens: a.produtos.slice(0, 3).map((x) => ({ nome: x.rotulo, valor: x.total, texto: n(x.total) })) }, titulo: `${p1.rotulo} é o produto mais citado`, texto: outros.length ? `Apareceu em ${n(p1.total)} conversas. Depois ${outros.length > 1 ? "vêm" : "vem"} ${juntar(outros.slice(0, 2).map((x) => minusculo(x.rotulo)))}.` : `Apareceu em ${n(p1.total)} conversas.` });

  const tema = (k: string) => a.temas.find((x) => x.chave === k)?.total ?? 0;
  const data = a.temas.find((x) => DATAS.includes(x.chave) && x.total >= 5);
  if (data) por({ chave: "data", peso: 76, aba: "assuntos", visual: { tipo: "numero", valor: data.total }, titulo: `${data.rotulo} movimentou o Direct`, texto: "Conversas em que os clientes falaram da data." });
  if (tema("franquia") >= 2) por({ chave: "franquia", peso: 92, aba: "assuntos", visual: { tipo: "numero", valor: tema("franquia") }, titulo: "Conversas sobre franquia", texto: "Conversas em que a franquia foi assunto." });
  if (tema("parcerias") >= 5) por({ chave: "parcerias", peso: 72, aba: "assuntos", visual: { tipo: "numero", valor: tema("parcerias") }, titulo: "Contatos de parceria ou divulgação", texto: "Conversas de quem chamou para propor parceria, divulgação ou serviço." });

  const c = a.clientes;
  if (c.pessoas >= 20) {
    if (p.temReserva && c.reservaram >= 5) por({ chave: "reservaram", peso: 88, aba: "clientes", visual: { tipo: "parte", valor: pct(c.reservaram, c.pessoas) }, titulo: `${pct(c.reservaram, c.pessoas)}% de quem chamou fez reserva`, texto: `${n(c.reservaram)} de ${n(c.pessoas)} pessoas saíram da conversa com a mesa marcada.` });
    if (c.escreveram >= 20 && pct(c.atendidas, c.escreveram) >= 80) por({ chave: "atendidas", peso: 87, aba: "clientes", visual: { tipo: "parte", valor: pct(c.atendidas, c.escreveram) }, titulo: `${pct(c.atendidas, c.escreveram)}% de quem escreveu teve resposta do bot`, texto: `${n(c.atendidas)} de ${n(c.escreveram)} pessoas que mandaram uma mensagem escrita.` });
    if (c.voltaram >= 3) por({ chave: "voltaram", peso: 52, aba: "clientes", visual: { tipo: "parte", valor: pct(c.voltaram, c.pessoas) }, titulo: `${qtd(c.voltaram, "pessoa voltou", "pessoas voltaram")} a chamar em outro dia`, texto: `É ${pct(c.voltaram, c.pessoas)}% de quem conversou.` });
  }
  if (a.horasPoupadas >= 3) por({ chave: "horas", peso: 99, aba: "respostas", visual: { tipo: "numero", valor: a.horasPoupadas }, titulo: "Horas economizadas da equipe", texto: `São ${MINUTOS_POR_ATENDIMENTO} minutos por atendimento. Cada mensagem respondida pelo bot conta como um.` });
  if (c.marcaram >= 3) por({ chave: "marcaram", peso: 82, aba: "clientes", visual: { tipo: "numero", valor: c.marcaram }, titulo: "Pessoas marcaram a casa nos Stories", texto: "Cada marcação chegou no Direct como mensagem." });
  const ate20 = a.rapidez[0].total + a.rapidez[1].total, medidas = soma(a.rapidez.map((x) => x.total));
  if (medidas >= 20 && pct(ate20, medidas) >= 60) por({ chave: "rapidez", peso: 58, aba: "respostas", visual: { tipo: "parte", valor: pct(ate20, medidas) }, titulo: `${pct(ate20, medidas)}% das respostas saem em até 20 segundos`, texto: `Em média, o cliente esperou ${tempoMedio(t) ?? 0} segundos.` });
  if (t.nao_soube >= 3) por({ chave: "nao_soube", peso: 84, aba: "respostas", visual: { tipo: "numero", valor: t.nao_soube }, titulo: "Perguntas sem resposta pronta", texto: `O bot respondeu ${taxaDeResposta(t) ?? 0}% do que pedia resposta.` });

  return l.sort((x, y) => y.peso - x.peso);
}
