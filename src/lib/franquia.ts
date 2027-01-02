import type { criarClienteAdmin } from "@/lib/supabase/admin";
import { PERIODOS, lerPeriodo, type Periodo } from "@/lib/periodosDaFranquia";
import { escreverLeituras, montarAnalise, type Analise, type DadosDeAnalise, type Leitura } from "@/lib/analises";
import { hojeEmSaoPauloISO, somarDiasISO } from "@/lib/datas";

type Admin = ReturnType<typeof criarClienteAdmin>;

// Franquia é só um grupo de contas: cada unidade continua sendo uma conta inteira, com bot, reserva e
// equipe próprios. Tudo aqui é leitura de números; nada mexe no atendimento.

export type Unidade = { id: string; nome: string; username: string | null; ativa: boolean; foto: string | null };
export type Franquia = { id: string; nome: string; unidades: Unidade[] };

const COLUNAS = "account_id, franquia_id, apelido, chatbot_accounts(page_name, instagram_username, active, foto_perfil_url)";

/** Todas as franquias (ou só uma) com as unidades dentro. */
export async function buscarFranquias(admin: Admin, id?: string): Promise<Franquia[]> {
  const franquias = admin.from("chatbot_franquias").select("id, nome").order("nome");
  const unidades = admin.from("chatbot_franquia_unidades").select(COLUNAS);
  const [f, u] = await Promise.all([id ? franquias.eq("id", id) : franquias, id ? unidades.eq("franquia_id", id) : unidades]);
  const erro = f.error ?? u.error;
  if (erro) throw new Error(erro.message);
  const lista = (u.data ?? []).map((l) => {
    const conta = l.chatbot_accounts as unknown as { page_name: string; instagram_username: string | null; active: boolean; foto_perfil_url: string | null } | null;
    return { franquia: l.franquia_id, id: l.account_id, nome: l.apelido?.trim() || conta?.page_name || "Unidade", username: conta?.instagram_username ?? null, ativa: conta?.active ?? false, foto: conta?.foto_perfil_url ?? null };
  });
  return (f.data ?? []).map((x) => ({
    id: x.id,
    nome: x.nome,
    unidades: lista.filter((l) => l.franquia === x.id).map(({ franquia: _, ...resto }) => resto).sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR")),
  }));
}

/** Uma conta sozinha no formato do painel, para usar a mesma tela e os mesmos números da franquia. */
export async function contaComoFranquia(admin: Admin, contaId: string): Promise<Franquia | null> {
  const { data, error } = await admin.from("chatbot_accounts").select("id, page_name, instagram_username, active, foto_perfil_url").eq("id", contaId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  const nome = data.page_name || "Conta";
  return { id: data.id, nome, unidades: [{ id: data.id, nome, username: data.instagram_username, ativa: data.active, foto: data.foto_perfil_url }] };
}

// ---------- período ----------

export { PERIODOS, lerPeriodo };
export type { Periodo };

function primeiroDiaDoMes(hoje: string, mesesAtras: number): string {
  const [ano, mes] = hoje.split("-").map(Number);
  return new Date(Date.UTC(ano, mes - 1 - mesesAtras, 1)).toISOString().slice(0, 10);
}

/** Datas do período e, quando dá para comparar, do período igual logo antes. */
export function datasDoPeriodo(p: Periodo, hoje: string): { de: string; ate: string; antes: { de: string; ate: string } | null } {
  if (p === "hoje") return { de: hoje, ate: hoje, antes: null };
  if (p === "3m" || p === "12m") return { de: primeiroDiaDoMes(hoje, p === "3m" ? 2 : 11), ate: hoje, antes: null };
  const dias = Number(p);
  const de = somarDiasISO(hoje, 1 - dias);
  return { de, ate: hoje, antes: { de: somarDiasISO(de, -dias), ate: somarDiasISO(de, -1) } };
}

// ---------- números ----------

export type Numeros = {
  pessoas: number; mensagens: number; respondidas: number; erros: number; reservas: number; reservas_pessoas: number;
  mensagens_det: number; respondidas_det: number; sem_texto: number; respondidas_fora: number; nao_soube: number;
  tempo_soma: number; tempo_qtd: number; proximas: number; proximas_pessoas: number;
};
type DadosDoBanco = {
  unidades: (Numeros & { account_id: string })[];
  dias: { dia: string; mensagens: number; respondidas: number; reservas: number }[];
  assuntos: Record<string, number>;
  horas: Record<string, number>;
  primeiro_dia: string | null;
  primeiro_detalhe: string | null;
};

const ZERADO: Numeros = {
  pessoas: 0, mensagens: 0, respondidas: 0, erros: 0, reservas: 0, reservas_pessoas: 0, mensagens_det: 0, respondidas_det: 0,
  sem_texto: 0, respondidas_fora: 0, nao_soube: 0, tempo_soma: 0, tempo_qtd: 0, proximas: 0, proximas_pessoas: 0,
};
export function somar(lista: Numeros[]): Numeros {
  const total = { ...ZERADO };
  for (const n of lista) for (const k of Object.keys(ZERADO) as (keyof Numeros)[]) total[k] += n[k];
  return total;
}

const pct = (parte: number, todo: number) => (todo > 0 ? Math.round((Math.min(parte, todo) / todo) * 100) : null);
/** Das mensagens que pediam resposta (marcação, foto e áudio que o bot não responde ficam de fora). */
export const taxaDeResposta = (n: Numeros) => pct(n.respondidas_det, n.mensagens_det - n.sem_texto);
export const foraDoHorario = (n: Numeros) => pct(n.respondidas_fora, n.respondidas_det);
export const tempoMedio = (n: Numeros) => (n.tempo_qtd > 0 ? Math.round(n.tempo_soma / n.tempo_qtd) : null);
export const semResposta = (n: Numeros) => Math.max(0, n.mensagens_det - n.sem_texto - n.respondidas_det);

export const ASSUNTOS: Record<string, string> = {
  reservas: "Reserva de mesa",
  precos: "Preços e promoções",
  cardapio: "Cardápio e produtos",
  horario: "Horário de funcionamento",
  endereco: "Endereço e unidades",
  pedidos: "Pedidos, encomendas e entrega",
  eventos: "Aniversários e eventos",
  pagamento: "Formas de pagamento",
  contato: "Falar com a equipe",
  emprego: "Vagas de emprego",
  reclamacoes: "Reclamações e atrasos",
};

/** No singular, para caber em "X é o que mais perguntam". */
export const ASSUNTO_DE: Record<string, string> = {
  reservas: "Reserva", precos: "Preço", cardapio: "Cardápio", horario: "Horário", endereco: "Endereço", pedidos: "Encomenda e entrega",
  eventos: "Aniversário e evento", pagamento: "Forma de pagamento", contato: "Falar com a equipe", emprego: "Vaga de emprego", reclamacoes: "Reclamação",
};

export type Coluna = { chave: string; curto: string; rotulo: string; mensagens: number; respondidas: number; reservas: number };
const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const curta = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

/** Um item por dia, semana (3 meses) ou mês (12 meses), sem buraco nos dias parados. */
export function montarColunas(dias: DadosDoBanco["dias"], de: string, ate: string, p: Periodo): Coluna[] {
  const porDia = new Map(dias.map((d) => [d.dia, d]));
  const colunas: Coluna[] = [];
  let i = 0;
  for (let dia = de; dia <= ate; dia = somarDiasISO(dia, 1), i++) {
    const chave = p === "12m" ? dia.slice(0, 7) : p === "3m" ? String(Math.floor(i / 7)) : dia;
    let c = colunas[colunas.length - 1];
    if (!c || c.chave !== chave) {
      const mes = `${MESES[Number(dia.slice(5, 7)) - 1]}/${dia.slice(2, 4)}`;
      c = { chave, curto: p === "12m" ? mes : curta(dia), rotulo: p === "12m" ? mes : curta(dia), mensagens: 0, respondidas: 0, reservas: 0 };
      colunas.push(c);
    } else if (p === "3m") c.rotulo = `${c.curto} a ${curta(dia)}`;
    const d = porDia.get(dia);
    if (d) { c.mensagens += d.mensagens; c.respondidas += d.respondidas; c.reservas += d.reservas; }
  }
  return colunas;
}

export type Painel = {
  periodo: Periodo;
  de: string;
  ate: string;
  total: Numeros;
  /** Só quando o período anterior inteiro já tinha números guardados. */
  antes: Numeros | null;
  porUnidade: (Unidade & { numeros: Numeros })[];
  colunas: Coluna[];
  assuntos: { chave: string; rotulo: string; total: number }[];
  horas: number[];
  temReserva: boolean;
  primeiroDia: string | null;
  primeiroDetalhe: string | null;
  /** O período anterior também tem tempo, perguntas sem resposta e porcentagens? */
  antesTemDetalhe: boolean;
  /** null se essa parte falhar: o resto do painel aparece do mesmo jeito. */
  analise: Analise | null;
  leituras: Leitura[];
};

async function consultar(admin: Admin, contas: string[], de: string, ate: string): Promise<DadosDoBanco> {
  const { data, error } = await admin.rpc("chatbot_dados_da_franquia", { p_contas: contas, p_de: de, p_ate: ate });
  if (error) throw new Error(error.message);
  return data as DadosDoBanco;
}

/** `unidadeId` tem de ser de dentro da franquia: id de fora é ignorado e mostra a franquia toda. */
export async function montarPainel(admin: Admin, franquia: Franquia, periodo: Periodo, unidadeId?: string, hoje = hojeEmSaoPauloISO()): Promise<Painel> {
  const escolhida = franquia.unidades.find((u) => u.id === unidadeId);
  const unidades = escolhida ? [escolhida] : franquia.unidades;
  const ids = unidades.map((u) => u.id);
  const { de, ate, antes } = datasDoPeriodo(periodo, hoje);
  const [dados, anteriores, { data: configs }, paraAnalise] = await Promise.all([
    consultar(admin, ids, de, ate),
    antes ? consultar(admin, ids, antes.de, antes.ate).catch(() => null) : null,
    admin.from("chatbot_account_settings").select("account_id, reserva_habilitada").in("account_id", ids),
    (async () => {
      const { data, error } = await admin.rpc("chatbot_analises_do_painel", { p_contas: ids, p_de: de, p_ate: ate });
      if (error) console.error("Falha ao buscar as análises do painel:", error.message);
      return error ? null : (data as DadosDeAnalise | null);
    })(),
  ]);
  const porConta = new Map(dados.unidades.map(({ account_id, ...n }) => [account_id, n]));
  const total = somar(dados.unidades);
  const inicio = dados.primeiro_dia && dados.primeiro_dia > de ? dados.primeiro_dia : de;
  const antesTemDetalhe = Boolean(antes && anteriores && dados.primeiro_detalhe && dados.primeiro_detalhe <= antes.de);
  const painel: Painel = {
    periodo, de: inicio, ate, total,
    antes: antes && anteriores && dados.primeiro_dia && dados.primeiro_dia <= antes.de ? somar(anteriores.unidades) : null,
    porUnidade: unidades.map((u) => ({ ...u, numeros: porConta.get(u.id) ?? ZERADO })).sort((a, b) => b.numeros.mensagens - a.numeros.mensagens),
    colunas: montarColunas(dados.dias, inicio, ate, periodo),
    assuntos: Object.entries(dados.assuntos).filter(([k]) => ASSUNTOS[k]).map(([chave, t]) => ({ chave, rotulo: ASSUNTOS[chave], total: t })).sort((a, b) => b.total - a.total),
    horas: Array.from({ length: 24 }, (_, h) => dados.horas[String(h)] ?? 0),
    temReserva: total.reservas > 0 || (configs ?? []).some((c) => c.reserva_habilitada),
    primeiroDia: dados.primeiro_dia,
    primeiroDetalhe: dados.primeiro_detalhe,
    antesTemDetalhe, analise: null, leituras: [],
  };
  if (paraAnalise?.clientes) {
    painel.analise = montarAnalise(paraAnalise, painel, antesTemDetalhe ? anteriores!.assuntos : null);
    painel.leituras = escreverLeituras(painel, painel.analise);
  }
  return painel;
}

const num = (v: number) => v.toLocaleString("pt-BR");
const plural = (v: number, um: string, varios: string) => `${num(v)} ${v === 1 ? um : varios}`;

export function resumirPainel(p: Painel): string {
  const t = p.total;
  const frase = PERIODOS.find((x) => x.chave === p.periodo)!.frase;
  if (t.mensagens === 0) return `${frase}, ainda não chegou nenhuma mensagem.`;
  const partes = [`${frase}, ${plural(t.pessoas, "pessoa chamou", "pessoas chamaram")} no Direct e o atendimento automático respondeu ${plural(t.respondidas, "mensagem", "mensagens")}.`];
  const fora = foraDoHorario(t);
  if (fora !== null && fora >= 10) partes.push(`${fora}% das respostas foram à noite, cedo ou no fim de semana.`);
  if (p.assuntos[0]) partes.push(`O assunto mais procurado foi ${p.assuntos[0].rotulo.toLowerCase()}.`);
  if (t.reservas > 0) partes.push(`Foram ${plural(t.reservas, "reserva", "reservas")}, para ${plural(t.reservas_pessoas, "pessoa", "pessoas")}.`);
  return partes.join(" ");
}
