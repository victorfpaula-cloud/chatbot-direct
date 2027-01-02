import { foraDoHorario, taxaDeResposta, tempoMedio, type Numeros, type Painel } from "@/lib/franquia";
import type { Medida } from "./Ranking";

// Contas e traços que a tela e o PDF do relatório dividem: um número nunca sai diferente nos dois.

export const n = (v: number) => v.toLocaleString("pt-BR");
export const dataCurta = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(2, 4)}`;
export const conta = (v: number, um: string, varios: string) => `${n(v)} ${v === 1 ? um : varios}`;
export const duracao = (s: number | null) => (s === null ? "–" : s < 60 ? `${s} s` : `${Math.floor(s / 60)} min`);
export const porcento = (v: number | null) => (v === null ? "–" : `${v}%`);
export const diaPorExtenso = (iso: string) => {
  const t = new Date(`${iso}T12:00:00Z`).toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
  return t.charAt(0).toUpperCase() + t.slice(1);
};

// Do claro ao escuro: serve para faixas que têm ordem.
export const TONS = ["#c7d2fe", "#818cf8", "#5b5ce0", "#3f3a9e"];
export const soma = (l: number[]) => l.reduce((x, y) => x + y, 0);
export const diaMaisCheio = (semana: number[][]) => semana.map(soma).reduce((m, v, i, l) => (v > l[m] ? i : m), 0);

export type PontoDoGrafico = { curto: string; titulo: string; recebidas: number; respondidas: number | null; reservas: number | null };

/** Curva que passa por todos os pontos sem subir além deles (monótona). */
export function curva(pontos: [number, number][]): string {
  if (pontos.length < 2) return "";
  // Com poucos pontos a curva inventaria um meio de caminho que não existe.
  if (pontos.length < 6) return `M${pontos.map((p) => p.join(" ")).join("L")}`;
  const inclinacao = pontos.slice(1).map(([x, y], i) => (y - pontos[i][1]) / (x - pontos[i][0]));
  const tangente = pontos.map((_, i) => {
    const a = inclinacao[i - 1], b = inclinacao[i];
    if (a === undefined) return b;
    if (b === undefined) return a;
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  });
  return pontos.slice(1).reduce((d, [x, y], i) => {
    const [x0, y0] = pontos[i];
    const h = (x - x0) / 3;
    return `${d}C${x0 + h} ${y0 + h * tangente[i]} ${x - h} ${y - h * tangente[i + 1]} ${x} ${y}`;
  }, `M${pontos[0][0]} ${pontos[0][1]}`);
}

/** Quais pontos levam rótulo embaixo do gráfico. */
export function marcasDoEixo(total: number): number[] {
  const passo = Math.max(1, Math.ceil((total - 1) / 5));
  return Array.from({ length: total }, (_, i) => i).filter((i) => i % passo === 0 && (i === 0 || total - 1 - i >= passo * 0.6)).concat(total > 1 ? [total - 1] : []);
}

/** A linha do tempo do painel: por hora no "hoje", por dia, semana ou mês nos outros. */
export function pontosDoGrafico(painel: Painel): PontoDoGrafico[] {
  const { horas, colunas, temReserva } = painel;
  const emHoras = painel.periodo === "hoje";
  const ultimaHora = horas.reduce((u, v, h) => (v > 0 ? h : u), 0);
  return emHoras
    ? horas.slice(0, Math.max(2, ultimaHora + 1)).map((v, h) => ({ curto: `${h}h`, titulo: `Das ${h}h às ${h + 1}h`, recebidas: v, respondidas: null, reservas: null }))
    : colunas.map((c) => ({
        curto: c.curto,
        titulo: c.chave.length === 10 ? diaPorExtenso(c.chave) : painel.periodo === "3m" ? `Semana de ${c.rotulo}` : c.rotulo,
        recebidas: c.mensagens, respondidas: c.respondidas, reservas: temReserva ? c.reservas : null,
      }));
}

export const CENTRO = 130;
export const DENTRO = 62;
export const FORA = 106;
export const ponto = (raio: number, graus: number) => {
  const r = ((graus - 90) * Math.PI) / 180;
  return `${(CENTRO + raio * Math.cos(r)).toFixed(2)} ${(CENTRO + raio * Math.sin(r)).toFixed(2)}`;
};
export const fatia = (raio: number, h: number) => {
  const a = h * 15 + 1.1, b = h * 15 + 13.9;
  return `M${ponto(DENTRO, a)}L${ponto(raio, a)}A${raio} ${raio} 0 0 1 ${ponto(raio, b)}L${ponto(DENTRO, b)}A${DENTRO} ${DENTRO} 0 0 0 ${ponto(DENTRO, a)}Z`;
};
export const comercial = (h: number) => h >= 9 && h < 18;

export type Bolha = { chave: string; rotulo: string; total: number };
/** Do maior para o menor, cada círculo no primeiro lugar livre a partir do centro. */
export function arrumarBolhas(itens: Bolha[]) {
  const maior = Math.max(1, ...itens.map((i) => i.total));
  const postas: { x: number; y: number; r: number; item: (typeof itens)[number] }[] = [];
  for (const item of itens) {
    // Raio mínimo para o nome caber; do maior para o menor, a partir do centro.
    const r = Math.max(13 + Math.max(...item.rotulo.split(" ").map((p) => p.length)) * 2.1, 62 * Math.sqrt(item.total / maior));
    let x = 0, y = 0;
    for (let passo = 0; passo < 4000; passo++) {
      const giro = passo * 0.35, raio = passo * 0.16;
      x = Math.cos(giro) * raio * 1.25; y = Math.sin(giro) * raio * 0.9;
      if (postas.every((p) => Math.hypot(p.x - x, p.y - y) >= p.r + r + 4)) break;
    }
    postas.push({ x, y, r, item });
  }
  const esq = Math.min(...postas.map((p) => p.x - p.r)), dir = Math.max(...postas.map((p) => p.x + p.r));
  const cima = Math.min(...postas.map((p) => p.y - p.r)), baixo = Math.max(...postas.map((p) => p.y + p.r));
  return { postas, esq, dir, cima, baixo, maior };
}

/** O que dá para comparar entre as unidades. */
export function montarMedidas(painel: Painel): Medida[] {
  const { total, porUnidade, temReserva } = painel;
  const taxa = taxaDeResposta(total);
  const pessoasDaRede = Math.round(total.pessoas / porUnidade.length);
  const medir = (chave: string, rotulo: string, explica: string, media: Medida["media"], de: (x: Numeros) => number | null, texto: (v: number | null) => string, menorMelhor?: boolean): Medida =>
    ({ chave, rotulo, explica, media, menorMelhor, itens: porUnidade.map((u) => { const valor = de(u.numeros); return { id: u.id, nome: u.nome, valor, texto: texto(valor) }; }) });
  const contagem = (v: number | null) => n(v ?? 0);
  return [
    medir("pessoas", "Pessoas", "Quantas pessoas chamaram em cada unidade.", { valor: pessoasDaRede, texto: `Média da rede: ${n(pessoasDaRede)}` }, (x) => x.pessoas, contagem),
    medir("mensagens", "Mensagens", "Quantas mensagens cada unidade recebeu.", { valor: Math.round(total.mensagens / porUnidade.length), texto: `Média da rede: ${n(Math.round(total.mensagens / porUnidade.length))}` }, (x) => x.mensagens, contagem),
    medir("respondidas", "Respondidas", "Do que pedia resposta, quanto o bot resolveu sozinho.", taxa === null ? null : { valor: taxa, texto: `Rede: ${taxa}%` }, taxaDeResposta, porcento),
    medir("tempo", "Tempo", "Espera média do cliente. Quem responde mais rápido vem primeiro.", tempoMedio(total) === null ? null : { valor: tempoMedio(total)!, texto: `Rede: ${duracao(tempoMedio(total))}` }, tempoMedio, duracao, true),
    medir("fora", "Fora do horário", "Das respostas, quantas saíram à noite, cedo ou no fim de semana.", foraDoHorario(total) === null ? null : { valor: foraDoHorario(total)!, texto: `Rede: ${foraDoHorario(total)}%` }, foraDoHorario, porcento),
    ...(temReserva ? [medir("reservas", "Reservas", "Reservas feitas em cada unidade.", null, (x) => x.reservas, contagem)] : []),
  ];
}
