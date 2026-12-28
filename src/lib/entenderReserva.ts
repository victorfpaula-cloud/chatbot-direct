import { diaDaSemanaDe, somarDiasISO } from "@/lib/datas";

// Lê dia, período (ou horário) e número de pessoas de uma frase solta: "amanhã às 19h, 10 pessoas".
// Regra da casa: na dúvida não entende nada, e o bot pergunta. Duas datas diferentes e "10 a 12
// pessoas" voltam vazios de propósito: reserva no dia errado custa mais caro que uma pergunta a mais.

export type Horario = { h: number; m: number };

export type PedidoEntendido = {
  dataISO?: string;
  /** Dia da semana e data que não combinam ("sábado 20/12", que é domingo). */
  diaTrocado?: { dataISO: string; diaFalado: number };
  /** "Sábado" dito num sábado, ou "sexta que vem": esta semana ou a outra? */
  doisDias?: string[];
  periodo?: "almoco" | "jantar";
  horario?: Horario;
  pessoas?: number;
  whatsapp?: string;
};

const DIAS_DA_SEMANA = ["domingo", "segunda", "terca", "quarta", "quinta", "sexta", "sabado"];
const MESES = "jan(?:eiro)?|fev(?:ereiro)?|mar(?:co)?|abr(?:il)?|mai(?:o)?|jun(?:ho)?|jul(?:ho)?|ago(?:sto)?|set(?:embro)?|out(?:ubro)?|nov(?:embro)?|dez(?:embro)?";
const INICIO_DOS_MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

const NUMEROS: Record<string, string> = { primeiro: "1", duas: "2", catorze: "14", trinta: "30" };
"dois tres quatro cinco seis sete oito nove dez onze doze treze quatorze quinze dezesseis dezessete dezoito dezenove vinte"
  .split(" ")
  .forEach((palavra, i) => (NUMEROS[palavra] = String(i + 2)));

const GENTE = "(?:pes+[oa]{1,2}s?|pax|lugar(?:es)?|cadeiras?|convidad[oa]s?)";
const PARTE = "(?:adult[oa]s?|criancas?|bebes?)";
const PARENTE =
  "(?:marido|espos[oa]|mulher|namorad[oa]|noiv[oa]|companheir[oa]|parceir[oa]|mae|pai|filh[oa]|irmao?|amig[oa]|sogr[oa]|cunhad[oa]|prim[oa]|ti[oa])";
/** O que pode vir logo depois do número pra ele valer sozinho: "mesa para 4, por favor" sim, "para 4 anos" não. */
const FIM = "(?= ?(?:$|[|;,.!?()-]|(?:e|no|na|em|com|para|pra|pro|por|as|da|de|do|la|ai|pf|pfv|obrigad[oa])\\b))";

const RESERVA_JA_FEITA =
  /(?<!\bnao )\b(?:fiz|fizemos|tenho|temos|tinha|tinhamos) (?:(?:uma|a|minha|nossa) )?reserva|\b(?:reservei|reservou|reservaram|ja reservamos)\b|\breservas? (?:ja )?(?:esta|ta|foi|ficou) (?:feita|confirmada|marcada|identificada|certa|ok)\b|\b(?:minha|nossa) reserva (?:esta|ta|foi|ficou|continua)\b/;
const DISPENSA_RESERVA = /\b(?:cancel|desmarc)|\bsem (?:fazer )?(?:uma |a )?reserv/;
const MINHA_RESERVA = /(?<!fazer )(?<!fazer a )\b(?:minha|nossa) reserva\b/;
/** "Quero fazer uma reserva" e mais nada. */
const SO_PEDE_RESERVA =
  /^(?:(?:oi+|ola|bom|boa|dia|tarde|noite|tudo|bem|eu|quero|queria|gostaria|preciso|vou|querer|posso|consigo|como|de|para|pra|fazer|uma?|a|nova|outra|mesas?|por|favor|reserv\w*)\W*)+$/;
const TELEFONE = /(?<![\d/])(?:\+?55[ -]?)?\(?\d{2}\)?[ .-]{0,3}(?:9[ .-]?)?\d{4}[ .-]?\d{4}(?![\d/])/;
/** O número antigo, não o novo: "de 4 pra 6", "ao invés de 8 pessoas, serão 9". */
const NUMERO_ANTIGO = /\bde \d{1,3}(?: pessoas)? (?=(?:para|pra|p) \d)|\b(?:ao inves|em vez|no lugar) de (?:umas |uns )?\d{1,3}(?: pessoas)?|\b(?:era|eram|estava|tava) (?:para |pra )?\d{1,3}(?: pessoas)?/g;
/** "Mesa de 4 lugares" e "mesa de canto" são a mesa da pessoa; "mesa de frios" e "mesa de sinuca" não. */
const MESA = "(?:(?:uma|1|duas|2) )?mes(?:a|as|inha)\\b(?! de (?!\\d|dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|canto|fora|dentro|casal|familia))";
/** "Queria uma mesa", "tem como separar uma mesa?", ou a frase que já começa em "mesa para 4". */
const PEDE_MESA = new RegExp(
  "\\b(?:quero|queria|queremos|queriamos|(?:gostaria|gostariamos|preciso|precisamos|precisava)(?: de)?|consigo|consegue|conseguem|conseguimos|" +
    "conseguir|pegar|ver|reservem|marque|garante|garantir|(?:separ|guard|marc|agend|arrum|arranj)(?:a|ar|e|em|arem))" +
    `(?: (?:pra|para|p) (?:mim|nos|(?:a )?gente))? ${MESA}|` +
    `^(?:(?:oi+|ola|bom dia|boa (?:tarde|noite)|tudo bem|seria|por favor)\\W+)*${MESA} (?:para|pra|p|pro|de|com)\\b` +
    ".*(?:\\d|\\b(?:dois|duas|tres|quatro|cinco|seis|sete|oito|nove|dez|casal|hoje|amanha|segunda|terca|quarta|quinta|sexta|sabado|domingo|almoco|jantar|noite)\\b)"
);
/** Quem já está a caminho, pergunta da fila, fala da mesa que já tem ou do aniversário (que tem resposta própria). */
const MESA_DE_OUTRO_JEITO = /\b(?:agora|chegando|a caminho|fila|espera|confirmad|marcad|garantid|aniver|niver)/;
const NAO_E_PEDIDO =
  /\bnao (?:vou|vamos|consigo|conseguimos|posso|podemos|quero|queremos|da|dara)\b|\b(?:necessari[oa]|obrigatori[oa])\b|\bprecisa(?:r|mos)?(?: de)?(?: fazer)?(?: uma)? reserv\w*[^.!;]*\?/;

export function normalizarFrase(texto: string): string {
  return texto
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .replace(/[º°ª]/g, "")
    .replace(/[–—]/g, "-")
    .replace(/…/g, ". ")
    .replace(/\n+/g, " ; ")
    .replace(/\s+/g, " ")
    .trim();
}

function dataQueExiste(ano: number, mes: number, dia: number): string | null {
  const d = new Date(Date.UTC(ano, mes - 1, dia));
  return d.getUTCMonth() === mes - 1 && d.getUTCDate() === dia ? d.toISOString().slice(0, 10) : null;
}

/** Sem ano, vale o próximo dia/mês que ainda vem. null pra data que não existe (31/02). */
function montarData(dia: number, mes: number, ano: string | undefined, hojeISO: string): string | null {
  if (ano) return dataQueExiste(Number(ano) + (ano.length === 2 ? 2000 : 0), mes, dia);
  const anoAtual = Number(hojeISO.slice(0, 4));
  const desteAno = dataQueExiste(anoAtual, mes, dia);
  return desteAno && desteAno >= hojeISO ? desteAno : dataQueExiste(anoAtual + 1, mes, dia);
}

/** "dia 5": deste mês se ainda não passou, senão do mês que vem. */
function proximoDiaDoMes(dia: number, hojeISO: string): string | null {
  const [ano, mes] = hojeISO.split("-").map(Number);
  const desteMes = dataQueExiste(ano, mes, dia);
  if (desteMes && desteMes >= hojeISO) return desteMes;
  return mes === 12 ? dataQueExiste(ano + 1, 1, dia) : dataQueExiste(ano, mes + 1, dia);
}

/** "sábado": o próximo, ou hoje mesmo se hoje é sábado. */
function proximoDiaDaSemana(dia: number, hojeISO: string): string {
  return somarDiasISO(hojeISO, (dia - diaDaSemanaDe(hojeISO) + 7) % 7);
}

/** Troca cada trecho reconhecido por "|", pra um número nunca ser lido duas vezes (20/12 não são 20 pessoas). */
function criarCortador(texto: string) {
  const corte = { resto: texto };
  return {
    corte,
    tirar(padrao: string, usar: (grupos: (string | undefined)[], antes: string) => void | false) {
      corte.resto = corte.resto
        .replace(new RegExp(padrao, "g"), (inteiro, ...args) => {
          const posicao = args.findIndex((a) => typeof a === "number");
          return usar(args.slice(0, posicao), args[posicao + 1].slice(0, args[posicao])) === false ? inteiro : " | ";
        })
        .replace(/ +/g, " ");
    },
  };
}

/** "um" e "uma" só viram número perto de gente: "uma reserva" não é 1 pessoa. */
const comAlgarismos = (texto: string) =>
  texto
    .replace(/\b(?:um|uma) (?=pes+oa|adult|crianc|bebe|filh)|^(?:so )?(?:um|uma)\b(?=\W*$)/g, "1 ")
    .replace(/\b[a-z]+\b/g, (palavra) => NUMEROS[palavra] ?? palavra);

type Leitura = Pick<PedidoEntendido, "dataISO" | "diaTrocado" | "doisDias"> & { resto: string };

function lerData(texto: string, hojeISO: string, esperandoData: boolean): Leitura {
  const porExtenso = new RegExp(`\\b[a-z]+(?= de (?:${MESES})\\b)`, "g"); // "dez de janeiro"
  const { corte, tirar } = criarCortador(texto.replace(porExtenso, (palavra) => NUMEROS[palavra] ?? palavra));
  const datas: (string | null)[] = [];
  const dias: number[] = [];
  const semana: number[] = [];
  const relativas: string[] = [];

  const comMes = ([dia, mes, ano]: (string | undefined)[]) => void datas.push(montarData(Number(dia), Number(mes), ano, hojeISO));
  tirar(`(?<![\\d/.:])(\\d{1,2}) ?/ ?(\\d{1,2})(?: ?/ ?(\\d{4}|\\d{2}))?(?![\\d/])(?! ?${GENTE})`, comMes);
  tirar(`(?<![\\d/.:-])(\\d{1,2})[-.](\\d{1,2})[-.](\\d{4})(?!\\d)`, comMes);
  tirar(`${esperandoData ? "(?<![\\d/.:-])" : "\\bdia "}(\\d{1,2})[-.](\\d{1,2})(?![\\d-])(?! ?${GENTE})`, comMes);
  tirar(`(?<!\\d)(\\d{1,2})o? ?(?:de |do |/|-)?(${MESES})\\b(?: ?(?:de |do |/)?(20\\d\\d))?(?! ?${GENTE})`, ([dia, mes, ano]) =>
    comMes([dia, String(INICIO_DOS_MESES.indexOf(mes!.slice(0, 3)) + 1), ano])
  );

  corte.resto = comAlgarismos(corte.resto);
  let duvida =
    /\bdias \d/.test(corte.resto) ||
    new RegExp(`\\bdia \\d{1,2} ?(?:ou|e|ate|-) ?(?:dia )?\\d{1,2}\\b(?! ?(?:${GENTE}|${PARTE}|h|:))`).test(corte.resto) ||
    // Sobrou mês sem dia, "sábado do mês que vem".
    new RegExp(`\\b(?:outr[oa] (?:semana|mes)|(?:mes|ano) que vem|proximo (?:mes|ano)|(?:${MESES}))\\b`).test(corte.resto);
  // "Próximo sábado" dito numa quarta: cada um entende de um jeito.
  const estaOuAOutra = /\b(?:que vem|proxim[oa]|seguinte)\b/.test(corte.resto);

  tirar(`\\bdia (\\d{1,2})o?\\b(?! ?(?:${GENTE}|:))`, ([dia]) => void dias.push(Number(dia)));
  tirar(
    `\\b(${DIAS_DA_SEMANA.join("|")}|sab)(s?)(?: ?-? ?feira(s?))?\\b(?! (?:vez|pessoa|mesa|unidade|opcao|passad[oa]|retrasad[oa]))` +
      `(?: ?[,(-]? ?(\\d{1,2})\\b(?! ?(?:${GENTE}|${PARTE}|h|:|/|\\.\\d|mesas?|anos)))?`,
    ([nome, plural, feiras, dia], antes) => {
      if (plural || feiras || /\bultim[oa] $/.test(antes)) return;
      semana.push(nome === "sab" ? 6 : DIAS_DA_SEMANA.indexOf(nome!));
      if (dia) dias.push(Number(dia));
    }
  );
  tirar("\\bdepois de amanha\\b", () => void relativas.push(somarDiasISO(hojeISO, 2)));
  tirar("\\b(?:amanhan?|amnha|amanah|amanhaa+)\\b", () => void relativas.push(somarDiasISO(hojeISO, 1)));
  tirar("\\b(?:hoje|hj)\\b", () => void relativas.push(hojeISO));
  if (/\b(?:essa|esta|nessa|nesta) noite\b/.test(corte.resto)) relativas.push(hojeISO);

  if (esperandoData && !datas.length && !dias.length && !semana.length && !relativas.length) {
    // Perguntou a data e veio só "19": é o dia.
    tirar("^\\D{0,12}(\\d{1,2})\\D{0,3}$", ([dia]) => void dias.push(Number(dia)));
  }

  const resto = corte.resto;
  const soODiaDaSemana = !datas.length && !dias.length && !relativas.length && semana.length > 0 && semana.every((d) => d === semana[0]);
  if (soODiaDaSemana && !duvida && (estaOuAOutra || semana[0] === diaDaSemanaDe(hojeISO))) {
    const primeiro = proximoDiaDaSemana(semana[0], hojeISO);
    return { doisDias: [primeiro, somarDiasISO(primeiro, 7)], resto };
  }
  // "Sábado que vem, dia 26" não deixa dúvida.
  duvida = !datas.length && (duvida || (estaOuAOutra && !(dias.length && semana.length)));
  const candidatas = datas.length
    ? datas
    : dias.length
      ? dias.map((d) => proximoDiaDoMes(d, hojeISO))
      : relativas.length
        ? relativas
        : semana.map((d) => proximoDiaDaSemana(d, hojeISO));
  const dataISO = candidatas[0];
  if (duvida || !dataISO || candidatas.some((c) => c !== dataISO)) return { resto };
  if (relativas.some((r) => r !== dataISO) || dias.some((d) => d !== Number(dataISO.slice(8)))) return { resto };

  const diaFalado = semana.find((d) => d !== diaDaSemanaDe(dataISO));
  if (diaFalado !== undefined) return datas.length || dias.length ? { diaTrocado: { dataISO, diaFalado }, resto } : { resto };
  return { dataISO, resto };
}

function periodoDoHorario({ h }: Horario): "almoco" | "jantar" | undefined {
  // Ninguém janta às 7 da manhã: "às 7" é 19h e "à 1" é 13h.
  const hora = h <= 10 ? h + 12 : h;
  return hora >= 11 && hora < 16 ? "almoco" : hora >= 17 ? "jantar" : undefined;
}

function lerHorario(frase: string, texto: string): Pick<PedidoEntendido, "horario" | "periodo"> & { resto: string } {
  const { corte, tirar } = criarCortador(texto);
  const almoco = /\balmo(?:c|ss?)/.test(frase);
  const noite = /\b(?:a|da|de|pela|essa|esta|nessa|nesta|hoje|amanha) noite\b(?! d[aeo]s? )|\banoite\b/.test(frase);
  const jantar = /\bjanta/.test(frase) || noite;
  const tarde = noite || jantar || /\b(?:da|de) tarde\b/.test(frase);

  const horarios: Horario[] = [];
  const guardar = ([hora, minutos]: (string | undefined)[], antes: string): void | false => {
    // "seguram a mesa até as 19h?" e "daqui a 2 horas" não são o horário da reserva (nem pessoas).
    if (/\b(?:ate(?: as| a)?|daqui(?: a)?|em|ha|durante|por|uns) $/.test(antes)) return;
    let h = Number(hora);
    const m = minutos === "meia" ? 30 : Number(minutos ?? 0);
    if (h > 23 || m > 59) return false;
    if (tarde && h >= 1 && h <= 11) h += 12;
    horarios.push({ h, m });
  };
  tirar("(?<![\\d/])(\\d{1,2})[:e](\\d{2})(?!\\d)(?: ?(?:hrs?|hs|horas?|h)\\b)?", guardar);
  tirar("(?<![\\d/])(\\d{1,2}) ?(?:hrs?|hs|horas?|h)(?:(\\d{2})(?:min|m)?(?!\\d)| e (meia|\\d{2})\\b)?(?![a-z])", ([h, m, meia], antes) => guardar([h, m ?? meia], antes));
  tirar("\\bmeio[- ]dia\\b(?: e (meia))?", ([meia], antes) => guardar(["12", meia], antes));
  tirar("(?<!\\d)(\\d{1,2})(?: e (meia|\\d{2}))? da (?:noite|tarde)\\b", guardar);
  tirar(`\\b(?:as|pras|pelas|das|apos|la pelas) (\\d{1,2})(?:[.:](\\d{2})| e (meia|\\d{2})\\b)?(?! ?(?:${GENTE}|${PARTE}))${FIM}`, ([h, m, meia], antes) =>
    guardar([h, m ?? meia], antes)
  );

  const horario = horarios[0] && horarios.every((x) => x.h === horarios[0].h && x.m === horarios[0].m) ? horarios[0] : undefined;
  const doHorario = horario && periodoDoHorario(horario);
  const falado = almoco === jantar ? undefined : almoco ? "almoco" : "jantar";
  const periodo = almoco && jantar ? undefined : falado && doHorario && falado !== doHorario ? undefined : falado ?? doHorario;
  return { horario, periodo, resto: corte.resto };
}

function lerPessoas(texto: string): number | undefined {
  // Faixa ("10 a 12", "7/8"), "mais 2" e "2 mesas de 4": só perguntando.
  if (/\b(?:adicion|acrescent|inclu|aument|remov|diminu)\w* (?:(?:mais|umas|uns|em) )*\d/.test(texto)) return undefined;
  if (new RegExp(`\\d ?(?:a|ou|e|ate|-|/) ?\\d{1,3} ?${GENTE}|(?:\\bmais|\\+) ?(?:de )?\\d{1,3} ?${GENTE}|\\b(?:[2-9]|\\d\\d) mesas\\b`).test(texto)) return undefined;

  const totais: number[] = [];
  const guardar = (padrao: string, usar = (n: number) => n) => {
    for (const achado of Array.from(texto.matchAll(new RegExp(padrao, "g")))) totais.push(usar(Number(achado[1])));
  };
  guardar(`(?<!\\d)([2-9]|\\d{2,3}) ?${GENTE}\\b`);
  guardar(`\\b(?:para|pra|p|so|somente|apenas) (1) pes+oa\\b`);
  guardar(`\\b(?:pessoas|lugares|convidados|quantidade|qtde?) ?[:=] ?(\\d{1,3})\\b`);
  guardar(`\\bmesas? ?(?:para|pra|p/?|de|com|c/) ?(?:umas |uns )?([2-9]|\\d{2,3})\\b(?! ?${PARTE})${FIM}`);
  guardar(`\\b(?:somos|seremos|seriamos|estamos|estaremos|sao|serao|seria|vamos|iremos) (?:em )?(?:umas |uns |so |apenas )?([2-9]|\\d{2,3})\\b(?! ?${PARTE})${FIM}`);
  guardar(`\\b(?:grupo|turma|total|familia) (?:de|com) ([2-9]|\\d{2,3})\\b${FIM}`);
  guardar(`\\b([2-9]) casais\\b`, (n) => n * 2);

  const somar = (padrao: string) => Array.from(texto.matchAll(new RegExp(padrao, "g"))).reduce((n, a) => n + Number(a[1]), 0);
  const adultos = somar(`(?<!\\d)(\\d{1,3}) ?adult[oa]s?\\b`) + (/\bcasal\b/.test(texto) ? 2 : 0);
  const criancas = somar(`(?<!\\d)(\\d{1,2}) ?(?:criancas?|bebes?|filh[oa]s?)\\b`);
  const dupla = new RegExp(`\\b(?:eu|mim) e (?:o |a )?(?:meu|minha) ${PARENTE}\\b(?! ?(?:,|e|mais|com)\\b)(?! ?,)`).test(texto) ? 2 : 0;
  // "casal com filhos", "2 adultos e crianças": falta o número.
  const semNumero = adultos + dupla > 0 && criancas === 0 && /\b(?:criancas?|bebes?|filh[oa]s?)\b/.test(texto) && !dupla;
  const partes = adultos + dupla > 0 && !semNumero ? adultos + dupla + criancas : 0;

  const total = totais[0];
  if (total === undefined) return partes || undefined;
  if (totais.some((n) => n !== total) || total > 200) return undefined;
  // "10 pessoas e 2 crianças" pode ser 10 ou 12. "10 pessoas, sendo 2 crianças" são 10.
  const sobra = partes || criancas;
  return sobra && sobra !== total && !/\bsendo\b/.test(texto) ? undefined : total;
}

function lerFrase(frase: string, hojeISO: string, esperandoData = false): PedidoEntendido & { resto: string } {
  const whatsapp = frase.match(TELEFONE)?.[0].trim();
  const { resto: semData, ...data } = lerData(frase.replace(TELEFONE, " | "), hojeISO, esperandoData);
  const { resto: semHora, ...hora } = lerHorario(frase, semData);
  const resto = semHora.replace(NUMERO_ANTIGO, " | ");
  return { ...data, ...hora, pessoas: lerPessoas(resto), whatsapp, resto };
}

/** O que dá pra aproveitar da mensagem. Objeto vazio quando ela não traz nada certo. */
export function entenderPedido(texto: string | undefined, hojeISO: string, esperandoData = false): PedidoEntendido {
  const frase = normalizarFrase(texto ?? "");
  if (!frase || RESERVA_JA_FEITA.test(frase) || MINHA_RESERVA.test(frase) || NAO_E_PEDIDO.test(frase)) return {};
  const { resto: _resto, ...lido } = lerFrase(frase, hojeISO, esperandoData);
  return Object.fromEntries(Object.entries(lido).filter(([, valor]) => valor !== undefined));
}

/**
 * Resposta pra "quantas pessoas?": aceita o número sozinho ("15", "somos em dez"), mas nunca o de uma
 * data, de um horário ou de um telefone. Já aconteceu: "quero mudar pro dia 20/12" virou uma mesa de 20.
 */
export function entenderQuantidade(texto: string | undefined, hojeISO: string): number | null {
  const { pessoas, resto } = lerFrase(normalizarFrase(texto ?? "").replace(/\bmais ou menos\b/g, " "), hojeISO);
  if (/\b(?:mais|menos|adicion|acrescent|inclu|aument|remov|diminu|tira)/.test(resto)) {
    // "mais 2 pessoas" não diz quantas são no total; "aumentar pra 6" diz.
    const total = resto.match(/\b(?:para|pra|somos|seremos|total(?: de)?)(?: em)? (\d{1,3})(?!\d)(?!.*\ba (?:mais|menos)\b)/);
    return total ? Number(total[1]) : null;
  }
  if (pessoas) return pessoas;
  if (/\d ?mesas\b/.test(resto)) return null;
  const solto = resto.match(/(?<![\d+./-])(?<!\b(?:pro|para o|no|dia) )(\d{1,3})(?!\d|[./-]\d)(?! ?(?:anos?|dias?|semanas?|mes(?:es)?|min|h\b|hora|reais|%|criancas?|bebes?|filh[oa]s?))/);
  const numero = solto ? Number(solto[1]) : 0;
  return numero > 0 ? numero : null;
}

export const ETAPAS_DA_DATA = ["data", "data_customizada", "conferir_data"];

/** Resposta a uma pergunta da reserva: além da frase inteira, vale a resposta curta ("15", "20h", "noite"). */
export function entenderResposta(etapa: string, texto: string | undefined, hojeISO: string): PedidoEntendido {
  // No meio do pedido, "minha reserva" é a que está sendo feita.
  let frase = normalizarFrase(texto ?? "").replace(/\b(?:minha|nossa) reserva\b/g, "a reserva");
  // "Sim, até sábado!" é despedida, não um dia novo.
  if (etapa === "confirmacao") {
    frase = frase.replace(/\bate (?:la|logo|mais|hoje|amanha|dia|segunda|terca|quarta|quinta|sexta|sabado|domingo)\b.*/, "");
  }
  const pedido = entenderPedido(frase, hojeISO, ETAPAS_DA_DATA.includes(etapa));

  // "4 pessoas, meu aniversário é dia 30" e "quanto custa hoje?" não mudam o dia que já foi escolhido.
  const outroAssunto = /\b(?:aniver|niver|nasc|casamento|formatura)/.test(frase) || (falaDePreco(frase) && ehPergunta(frase));
  if (!ETAPAS_DA_DATA.includes(etapa) && outroAssunto) {
    delete pedido.dataISO;
    delete pedido.diaTrocado;
    delete pedido.doisDias;
  }
  if (etapa === "pessoas" && !pedido.pessoas) {
    const pessoas = entenderQuantidade(texto, hojeISO);
    if (pessoas) pedido.pessoas = pessoas;
  }
  if (etapa === "periodo" && !pedido.periodo && /(?<!\bboa )\bnoite\b/.test(frase) && !/\balmo/.test(frase)) pedido.periodo = "jantar";
  if (etapa === "horario_livre" && Object.keys(pedido).length === 0) {
    const solto = frase.match(/^\D*(\d{1,2})(?:[.,](\d{2}))?\D*$/);
    const horario = { h: Number(solto?.[1]), m: Number(solto?.[2] ?? 0) };
    if (solto && horario.h <= 23 && horario.m <= 59) pedido.horario = horario;
  }
  if (etapa === "whatsapp" && !pedido.whatsapp) {
    // Sem DDD ou de outro país também vale. Data escrita com barra não conta como telefone.
    const digitos = frase.replace(/\d{1,2}\/\d{1,2}(?:\/\d{2,4})?/g, "").replace(/\D/g, "");
    if (digitos.length >= 8) pedido.whatsapp = texto!.trim();
  }
  return pedido;
}

/** Tem a palavra "reserva", mas é pra cancelar, falar de uma que já existe ou ir sem: não abre uma nova. */
export function naoPedeReservaNova(texto: string): boolean {
  const frase = normalizarFrase(texto);
  return DISPENSA_RESERVA.test(frase) || RESERVA_JA_FEITA.test(frase) || EXCLUI_A_RESERVA.test(frase);
}

/** Uma letra a mais, a menos, trocada ou fora de lugar. */
function quaseIgual(a: string, b: string): boolean {
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const resto = (pulaA: number, pulaB: number) => a.slice(i + pulaA) === b.slice(i + pulaB);
  return resto(1, 1) || resto(1, 0) || resto(0, 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && resto(2, 2));
}

/** "Resevar", "resrva" e "reserve" viram a palavra certa. "Preservar" e "reservei" ficam como estão. */
export function corrigirReserva(texto: string): string {
  return texto.replace(/\p{L}+/gu, (palavra) => {
    const escrita = normalizarFrase(palavra);
    if (escrita.includes("reserva") || escrita.startsWith("p")) return palavra;
    return ["reserva", "reservar", "reservas", "reservando"].find((certa) => quaseIgual(escrita, certa)) ?? palavra;
  });
}

/** Pede uma mesa sem a palavra "reserva": "queria uma mesa", "mesa para 4 pessoas". Na dúvida, não. */
export function pedeMesa(texto: string): boolean {
  const frase = normalizarFrase(texto);
  return (
    PEDE_MESA.test(frase) &&
    !MESA_DE_OUTRO_JEITO.test(frase) &&
    !NAO_E_PEDIDO.test(frase) &&
    !falaDePreco(frase) &&
    !naoPedeReservaNova(frase)
  );
}

/** "A reserva vai estar em que nome?": pergunta sobre a que já existe. Só vale pra quem tem uma. */
export function perguntaDaReservaFeita(texto: string): boolean {
  return /\bem (?:que|qual) nome\b|^(?:(?:e|mas|oi|ola|ah)\W+)*a reserva (?:vai|esta|ta|ficou|fica|foi|sera|e)\b/.test(normalizarFrase(texto));
}

const CANCELAR = "(?:can[cs]el(?:ar?|e|o|amento|ando)|desmar(?:car?|que|co|cando))";
/** "Não quero cancelar", "não cancela" e "cancela não": é pra manter. */
const NAO_CANCELAR =
  /\bnao (?:(?:quero|queria|vou|vamos|pode|podem|precisa|precisam|era pra|e pra) )?(?:mais )?(?:can[cs]el|desmar[cq])|\b(?:can[cs]el|desmar[cq])\w* nao(?=\W*(?:$|por favor|viu|obrigad))/;

/** "Cancela 2 pessoas": diminuir a mesa, não desmarcar. */
const CANCELA_SO_ALGUNS = /\b(?:can[cs]el|desmar[cq])\w* (?:\d+|uma?|dois|duas|tres|quatro|cinco|alguns|algumas) (?:pessoa|lugar|cadeira|convidad)/;
const EXCLUI_A_RESERVA =
  /\b(?:exclu(?:ir|a|i)|apag(?:ar?|ue)|remov(?:er|a|e)|retir(?:ar?|e)|tir(?:ar?|e)|desist(?:ir|o|i) d[ae]) (?:(?:a|essa|esta|minha|nossa) )*reservas?\b/;

/**
 * Pedido pra desmarcar: "reserva" quando a frase diz o quê, "solto" quando é só "cancelar". Pergunta
 * sobre algo que já aconteceu ("foi cancelada?") e cancelamento de encomenda não contam.
 */
export function pedeCancelamento(texto: string | undefined): "reserva" | "solto" | null {
  const frase = normalizarFrase(texto ?? "");
  if (EXCLUI_A_RESERVA.test(frase)) return "reserva";
  if (!new RegExp(`\\b${CANCELAR}\\b`).test(frase) || NAO_CANCELAR.test(frase) || CANCELA_SO_ALGUNS.test(frase)) return null;
  if (/\b(?:reserv|mesas?\b)/.test(frase)) return "reserva";
  return /\b(?:pedido|encomenda|compra|entrega|delivery|ifood)/.test(frase) ? null : "solto";
}

/** Resposta a "Quer cancelar?". Na dúvida é null: ninguém perde a mesa por uma frase mal lida. */
export function respondeCancelamento(texto: string | undefined): boolean | null {
  const frase = normalizarFrase(texto ?? "").replace(/^(?:(?:oi|ola|ah|entao|infelizmente|bom dia|boa tarde|boa noite)\W+)+/, "");
  // Pergunta, ou número no meio ("sim, só 2 vão"): melhor perguntar de novo.
  if (/[?\d]/.test(frase) || CANCELA_SO_ALGUNS.test(frase)) return null;
  if (
    NAO_CANCELAR.test(frase) ||
    /\b(?:manter|mantem|mantenha)\b/.test(frase) ||
    /^(?:(?:nao|n)\W*)+(?:(?:quero|precisa|por enquanto|obrigad[oa]|por favor)\W*)*$|^(?:na verdade|acho que|melhor) nao\W*$|^(?:deixa|esquece)\b(?!.*cancel)/.test(frase)
  ) {
    return false;
  }
  const pede = `^(?:(?:sim|isso|eu|quero|queria|gostaria de|preciso|pode|poderia|vou|por favor|por gentileza)\\W+)*${CANCELAR}\\b`;
  if (new RegExp(pede).test(frase)) return true;
  // "Sim, mas queria mudar pra domingo" não é um sim.
  if (/^s+(?:i+m*)?\b|^(?:👍|👌|✅)/.test(frase)) return /\b(?:mas\b|mud|troc|alter|remarc|transfer|pessoa|lugar)/.test(frase) ? null : true;
  return /^(?:isso|claro|quero|pode|confirmo|com certeza|por favor)(?:\W+(?:sim|ser|mesmo|por favor|obrigad[oa]))*\W*$/.test(frase) || null;
}

/** Pergunta de verdade, com ou sem "?". Um "?" sozinho não é. */
export function ehPergunta(texto: string | undefined): boolean {
  const frase = normalizarFrase(texto ?? "");
  return (
    /[a-z].*\?/.test(frase) ||
    /^(?:(?:oi+|ola|e|mas|ah|bom dia|boa (?:tarde|noite)|por favor)\W+)*(?:qual|quais|quant[oa]s?(?! antes)|(?:gostaria de|queria|quero) saber)\b/.test(frase)
  );
}

/** "É possível?", "tem vaga?" no meio da reserva: só dá pra saber depois de ter o dia e as pessoas. */
export function perguntaSeDa(texto: string | undefined): boolean {
  return /^(?:(?:oi+|e|mas|sera|que|ainda|voces?|vcs?|ai)\W+)*(?:possivel|seria possivel|(?:tem|teria) (?:como|vagas?|lugar(?:es)?|mesas?|disponibilidade)|da(?:ria)?(?: certo| tempo)?|conseguem?|consigo|pode(?:m|ria)?(?: ser)?|posso|rola)(?:\W+(?:isso|ai|(?:pra|para) mim|por favor|ainda))*\W*\?\W*$/.test(
    normalizarFrase(texto ?? "")
  );
}

export function falaDePreco(texto: string): boolean {
  return /\b(?:valor(?:es)?|precos?|quanto (?:custa|fica|sai|e|esta|ta)|pag(?:a|ar|amento)|descontos?|promocao|gratis)\b/.test(normalizarFrase(texto));
}

/** No meio da reserva: "quero fazer uma reserva" recomeça, "quero reservar a mesa da janela" não. */
export function soPedeReserva(texto: string): boolean {
  return SO_PEDE_RESERVA.test(normalizarFrase(texto));
}
