import { Circle, Defs, Document, Font, Image, Line, LinearGradient, Page, Path, RadialGradient, Rect, Stop, StyleSheet, Svg, Text, View } from "@react-pdf/renderer";
import type { ReactNode } from "react";
import { DIAS_DA_SEMANA, MINUTOS_POR_ATENDIMENTO, type Visual } from "@/lib/analises";
import { ASSUNTO_DE, foraDoHorario, resumirPainel, semResposta, taxaDeResposta, tempoMedio, type Franquia, type Painel } from "@/lib/franquia";
import type { AtendimentoAgrupado } from "@/lib/relatorioSemanal";
import { CENTRO, DENTRO, FORA, TONS, arrumarBolhas, comercial, conta, curva, dataCurta, diaMaisCheio, duracao, fatia, marcasDoEixo, montarMedidas, n, pontosDoGrafico, ponto, porcento, soma } from "@/app/franquia/pecas/desenho";
import { OUTFIT_400, OUTFIT_500, OUTFIT_600 } from "./fonte";

Font.register({ family: "Outfit", fonts: [{ src: OUTFIT_400, fontWeight: 400 }, { src: OUTFIT_500, fontWeight: 500 }, { src: OUTFIT_600, fontWeight: 600 }] });
Font.registerHyphenationCallback((palavra) => [palavra]);

export type MesDoRelatorio = { mes: string; pessoas: number; mensagens: number; reservas: number | null; reservas_pessoas: number | null };
export type DadosDoPdf = {
  franquia: Franquia;
  painel: Painel;
  unidadeId?: string;
  /** Fotos já baixadas, por unidade. */
  fotos?: Record<string, string>;
  atendimentos?: AtendimentoAgrupado[];
  meses?: MesDoRelatorio[];
  stories?: { dataISO: string; total: number }[] | null;
};

const L = 531; // largura útil da folha
const COR = { fundo: "#07070f", claro: "#ffffff", texto: "#d4d4dc", fraco: "#9a9aa8", linha: "#25253a", trilho: "#1d1d2b", indigo: "#6366f1", lilas: "#818cf8", gelo: "#c7d2fe", verde: "#10b981", ambar: "#fbbf24" };
const s = StyleSheet.create({
  folha: { backgroundColor: COR.fundo, color: COR.texto, fontFamily: "Outfit", fontSize: 10, paddingTop: 78, paddingBottom: 46, paddingHorizontal: 32 },
  titulo: { fontSize: 26, fontWeight: 600, color: COR.claro, marginBottom: 14 },
  bloco: { backgroundColor: "#11111c", borderWidth: 1, borderColor: COR.linha, borderRadius: 16, padding: 16 },
  tituloDoBloco: { fontSize: 14, fontWeight: 600, color: COR.claro, lineHeight: 1.2 },
  apoio: { fontSize: 9, color: COR.fraco, marginTop: 4, lineHeight: 1.35 },
  linha: { flexDirection: "row", alignItems: "center" },
  forte: { fontWeight: 600, color: COR.claro },
});

/** A fonte só tem letras latinas: troca as enfeitadas pelas comuns e tira emoji. */
export const soLetras = (t: string) => t.normalize("NFKC").replace(/[^\u0020-\u007e\u00a0-\u00ff\u0100-\u017f–—‘’“”•…]/g, "").replace(/\s+/g, " ").trim();
const mesPorExtenso = (iso: string) => {
  const nome = new Date(`${iso.slice(0, 7)}-15T12:00:00Z`).toLocaleDateString("pt-BR", { month: "long", timeZone: "UTC" });
  return `${nome.charAt(0).toUpperCase()}${nome.slice(1)} de ${iso.slice(0, 4)}`;
};
const hora = (iso: string | null) => (iso ? new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit" }).format(new Date(iso)) : "–");

function Bloco({ titulo, apoio, largura = L, children }: { titulo: string; apoio?: string; largura?: number; children: ReactNode }) {
  return (
    <View style={[s.bloco, { width: largura }]} wrap={false}>
      <Text style={s.tituloDoBloco}>{titulo}</Text>
      {apoio ? <Text style={s.apoio}>{apoio}</Text> : null}
      <View style={{ marginTop: 14, flexGrow: 1 }}>{children}</View>
    </View>
  );
}
const Fila = ({ children }: { children: ReactNode }) => <View style={{ flexDirection: "row", justifyContent: "space-between", marginBottom: 12 }} wrap={false}>{children}</View>;

function Barra({ parte, cor = COR.indigo, altura = 7, marca }: { parte: number; cor?: string; altura?: number; marca?: number }) {
  return (
    <View style={{ height: altura, borderRadius: altura / 2, backgroundColor: COR.trilho }}>
      <View style={{ height: altura, borderRadius: altura / 2, backgroundColor: cor, width: `${Math.min(100, Math.max(parte > 0 ? 2 : 0, parte * 100))}%` }} />
      {marca !== undefined ? <View style={{ position: "absolute", top: -2, left: `${Math.min(99.4, marca * 100)}%`, width: 1.5, height: altura + 4, backgroundColor: COR.ambar }} /> : null}
    </View>
  );
}

/** Uma faixa só, dividida do mais claro ao mais escuro, com a legenda embaixo. */
function Faixa({ itens, total, comNumero }: { itens: { rotulo: string; total: number }[]; total: number; comNumero?: boolean }) {
  return (
    <View>
      <View style={{ flexDirection: "row", height: 30, borderRadius: 8, overflow: "hidden" }}>
        {itens.map((t, i) => (t.total > 0 ? <View key={t.rotulo} style={{ flexGrow: t.total, flexShrink: 1, flexBasis: 0, backgroundColor: TONS[i], marginLeft: i && itens.slice(0, i).some((x) => x.total > 0) ? 1.5 : 0 }} /> : null))}
      </View>
      {itens.map((t, i) => (
        <View key={t.rotulo} style={[s.linha, { marginTop: 9 }]}>
          <View style={{ width: 8, height: 8, borderRadius: 2.5, backgroundColor: TONS[i], marginRight: 8 }} />
          <Text style={{ flex: 1 }}>{t.rotulo}</Text>
          {comNumero ? <Text style={{ color: COR.fraco }}>{n(t.total)}</Text> : null}
          <Text style={[s.forte, { width: 38, textAlign: "right" }]}>{Math.round((t.total / Math.max(1, total)) * 100)}%</Text>
        </View>
      ))}
    </View>
  );
}

function Movimento({ painel }: { painel: Painel }) {
  const pontos = pontosDoGrafico(painel);
  const A = painel.temReserva ? 128 : 178, W = L - 36;
  if (pontos.length < 2) return null;
  const maior = Math.max(1, ...pontos.map((p) => p.recebidas)) * 1.06;
  const x = (i: number) => (i / (pontos.length - 1)) * W;
  const traco = (v: (p: (typeof pontos)[number]) => number) => curva(pontos.map((p, i) => [Number(x(i).toFixed(2)), Number((A - (v(p) / maior) * A).toFixed(2))]));
  const recebidas = traco((p) => p.recebidas);
  const temRespondidas = pontos.some((p) => p.respondidas !== null);
  const cheia = temRespondidas ? traco((p) => p.respondidas ?? 0) : recebidas;
  const marcas = marcasDoEixo(pontos.length);
  return (
    <View style={{ marginTop: 16 }}>
      <Svg width={W} height={A + 2} viewBox={`0 -1 ${W} ${A + 2}`}>
        <Defs>
          <LinearGradient id="area" gradientUnits="userSpaceOnUse" x1={0} y1={0} x2={0} y2={A}>
            <Stop offset="0" stopColor={COR.indigo} stopOpacity={0.85} />
            <Stop offset="1" stopColor={COR.indigo} stopOpacity={0.08} />
          </LinearGradient>
        </Defs>
        {[0.25, 0.5, 0.75].map((g) => <Line key={g} x1={0} x2={W} y1={A * g} y2={A * g} stroke="#2b2b45" strokeWidth={0.5} />)}
        <Path d={`${cheia}L${W} ${A}L0 ${A}Z`} fill="url(#area)" />
        {temRespondidas ? <Path d={cheia} fill="none" stroke={COR.lilas} strokeWidth={1.4} /> : null}
        <Path d={recebidas} fill="none" stroke="#f5f5ff" strokeWidth={1.8} strokeLinecap="round" />
        <Line x1={0} x2={W} y1={A} y2={A} stroke="#3a3a55" strokeWidth={0.7} />
      </Svg>
      <View style={{ height: 14, marginTop: 5 }}>
        {marcas.map((i) => <Text key={i} style={{ position: "absolute", width: 60, left: i === 0 ? 0 : i === pontos.length - 1 ? W - 60 : x(i) - 30, textAlign: i === 0 ? "left" : i === pontos.length - 1 ? "right" : "center", fontSize: 8, color: COR.fraco }}>{pontos[i].curto}</Text>)}
      </View>
      {temRespondidas ? (
        <View style={[s.linha, { marginTop: 4 }]}>
          <View style={{ width: 12, height: 2, backgroundColor: "#f5f5ff", marginRight: 5 }} /><Text style={{ fontSize: 8.5, marginRight: 14 }}>Recebidas</Text>
          <View style={{ width: 12, height: 8, borderRadius: 2, backgroundColor: COR.indigo, marginRight: 5 }} /><Text style={{ fontSize: 8.5 }}>Respondidas pelo bot</Text>
        </View>
      ) : null}
    </View>
  );
}

function Desenho({ v }: { v: Visual }) {
  if (v.tipo === "numero") return <Text style={{ fontSize: 34, fontWeight: 600, color: COR.claro, lineHeight: 1 }}>{n(v.valor)}</Text>;
  if (v.tipo === "variacao")
    return (
      <View style={s.linha}>
        <Svg width={22} height={22} viewBox="0 0 24 24"><Path d={v.valor > 0 ? "M6 18L18 6M8 6L18 6L18 16" : "M6 6L18 18M18 8L18 18L8 18"} fill="none" stroke={v.valor > 0 ? "#34d399" : COR.ambar} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" /></Svg>
        <Text style={{ fontSize: 30, fontWeight: 600, color: COR.claro, lineHeight: 1, marginLeft: 6 }}>{Math.abs(v.valor)}%</Text>
      </View>
    );
  if (v.tipo === "parte")
    return <Svg width={50} height={50} viewBox="0 0 100 100">{Array.from({ length: 100 }, (_, i) => <Circle key={i} cx={(i % 10) * 10 + 5} cy={Math.floor(i / 10) * 10 + 5} r={3.6} fill={i < v.valor ? COR.lilas : "#26263a"} />)}</Svg>;
  if (v.tipo === "colunas") {
    const maior = Math.max(1, ...v.valores), passo = 96 / v.valores.length;
    return <Svg width={96} height={48} viewBox="0 0 96 48">{v.valores.map((x, i) => { const h = Math.max(2, (x / maior) * 48); return <Rect key={i} x={i * passo} y={48 - h} width={passo - 1.5} height={h} rx={1.5} fill={v.destaque.includes(i) ? COR.lilas : "#30304a"} />; })}</Svg>;
  }
  const maior = Math.max(1, ...v.itens.map((i) => i.valor));
  return (
    <View style={{ width: 205 }}>
      {v.itens.map((i, k) => (
        <View key={i.nome} style={[s.linha, { marginTop: k ? 6 : 0 }]}>
          <Text style={{ width: 74, fontSize: 9, maxLines: 1, textOverflow: "ellipsis" }}>{soLetras(i.nome)}</Text>
          <View style={{ flex: 1 }}><Barra parte={i.valor / maior} cor={k === 0 ? COR.lilas : "#4a4a63"} altura={5} /></View>
          <Text style={[s.forte, { width: 32, fontSize: 9, textAlign: "right" }]}>{i.texto}</Text>
        </View>
      ))}
    </View>
  );
}

function MapaDaSemana({ semana }: { semana: number[][] }) {
  const maior = Math.max(1, ...semana.flat());
  const com = semana[0].map((_, h) => h).filter((h) => semana.some((d) => d[h] > 0));
  const de = Math.min(6, com[0] ?? 6), ate = Math.max(23, com[com.length - 1] ?? 23);
  const horas = Array.from({ length: ate - de + 1 }, (_, i) => de + i);
  const W = 310, E = 26, D = 26, passo = (W - E - D) / horas.length;
  const mistura = (p: number) => "#" + [[0x37, 0xc7], [0x31, 0xd2], [0x80, 0xfe]].map(([a, b]) => Math.round(a + (b - a) * p).toString(16).padStart(2, "0")).join("");
  return (
    <Svg width={W} height={196} viewBox={`0 0 ${W} 196`}>
      {semana.map((dia, d) => [
        <Text key={`n${d}`} x={0} y={d * 25 + 15} style={{ fontFamily: "Outfit", fontSize: 8.5 }} fill={COR.fraco}>{DIAS_DA_SEMANA[d].slice(0, 3)}</Text>,
        ...horas.map((h, i) => <Rect key={`${d}-${h}`} x={E + i * passo + 0.8} y={d * 25 + 1} width={passo - 1.6} height={22} rx={3} fill={dia[h] ? mistura(dia[h] / maior) : "#191926"} />),
        <Text key={`t${d}`} x={W} y={d * 25 + 15} textAnchor="end" style={{ fontFamily: "Outfit", fontSize: 8.5, fontWeight: 600 }} fill={COR.claro}>{n(soma(dia))}</Text>,
      ])}
      {horas.map((h, i) => (h % 3 === 0 ? <Text key={h} x={E + (i + 0.5) * passo} y={188} textAnchor="middle" style={{ fontFamily: "Outfit", fontSize: 8 }} fill={COR.fraco}>{`${h}h`}</Text> : null))}
    </Svg>
  );
}

function Relogio({ horas, fora }: { horas: number[]; fora: number | null }) {
  const maior = Math.max(1, ...horas);
  return (
    <View style={{ alignItems: "center" }}>
      <Svg width={164} height={164} viewBox="0 0 260 260">
        {horas.map((_, h) => <Path key={`f${h}`} d={fatia(FORA, h)} fill="#1a1a28" />)}
        {horas.map((v, h) => (v > 0 ? <Path key={h} d={fatia(DENTRO + Math.max(4, Math.sqrt(v / maior) * (FORA - DENTRO)), h)} fill={comercial(h) ? COR.gelo : COR.indigo} /> : null))}
        {[0, 6, 12, 18].map((h) => { const [x, y] = ponto(121, h * 15).split(" ").map(Number); return <Text key={h} x={x} y={y + 4} textAnchor="middle" style={{ fontFamily: "Outfit", fontSize: 12 }} fill={COR.fraco}>{`${h}h`}</Text>; })}
        <Text x={CENTRO} y={CENTRO + 6} textAnchor="middle" style={{ fontFamily: "Outfit", fontSize: 32, fontWeight: 600 }} fill={COR.claro}>{porcento(fora)}</Text>
        <Text x={CENTRO} y={CENTRO + 24} textAnchor="middle" style={{ fontFamily: "Outfit", fontSize: 12 }} fill={COR.texto}>fora do horário</Text>
      </Svg>
      <View style={[s.linha, { marginTop: 8 }]}>
        <View style={{ width: 8, height: 8, borderRadius: 2, backgroundColor: COR.gelo, marginRight: 5 }} /><Text style={{ fontSize: 8, marginRight: 10 }}>9h às 18h</Text>
        <View style={{ width: 8, height: 8, borderRadius: 2, backgroundColor: COR.indigo, marginRight: 5 }} /><Text style={{ fontSize: 8 }}>Noite e madrugada</Text>
      </View>
    </View>
  );
}

function Bolhas({ itens }: { itens: Parameters<typeof arrumarBolhas>[0] }) {
  const { postas, esq, dir, cima, baixo, maior } = arrumarBolhas(itens);
  const w = dir - esq + 4, h = baixo - cima + 4, escala = Math.min(218 / w, 300 / h);
  return (
    <Svg width={w * escala} height={h * escala} viewBox={`${esq - 2} ${cima - 2} ${w} ${h}`}>
      {postas.map(({ x, y, r, item }, i) => <Circle key={item.chave} cx={x} cy={y} r={r} fill={COR.indigo} fillOpacity={i === 0 ? 1 : 0.28 + 0.3 * (item.total / maior)} />)}
      {postas.flatMap(({ x, y, r, item }) => {
        const palavras = item.rotulo.length > 10 ? item.rotulo.split(/ (?=\S+$)/) : [item.rotulo];
        const letra = Math.min(17, Math.max(10.5, r / 3.6)), numero = Math.min(28, Math.max(12, r / 2.2));
        const topo = y - (palavras.length * letra + numero) / 2 + letra * 0.85;
        return [
          ...palavras.map((p, k) => <Text key={`${item.chave}${k}`} x={x} y={topo + k * letra} textAnchor="middle" style={{ fontFamily: "Outfit", fontSize: letra }} fill={COR.claro}>{p}</Text>),
          <Text key={`${item.chave}n`} x={x} y={topo + (palavras.length - 1) * letra + numero * 0.98} textAnchor="middle" style={{ fontFamily: "Outfit", fontSize: numero, fontWeight: 600 }} fill={COR.claro}>{n(item.total)}</Text>,
        ];
      })}
    </Svg>
  );
}

function Serie({ valores, maior }: { valores: number[]; maior: number }) {
  if (valores.length < 2) return null;
  const pontos = valores.map((v, i) => `${((i / (valores.length - 1)) * 200).toFixed(1)} ${(28 - (v / maior) * 26).toFixed(1)}`).join("L");
  return <Svg width={200} height={30} viewBox="0 0 200 30"><Path d={`M${pontos}L200 30L0 30Z`} fill={COR.indigo} fillOpacity={0.22} /><Path d={`M${pontos}`} fill="none" stroke="#a5b4fc" strokeWidth={1.3} /></Svg>;
}

/** Parte de um círculo, a partir do alto. 100% para um fio antes de fechar, senão o arco some. */
function arco(parte: number): string {
  const g = (Math.min(99.99, parte) / 100) * 2 * Math.PI;
  return `M60 8A52 52 0 ${parte > 50 ? 1 : 0} 1 ${(60 + 52 * Math.sin(g)).toFixed(3)} ${(60 - 52 * Math.cos(g)).toFixed(3)}`;
}

export function RelatorioPdf({ franquia, painel, unidadeId, fotos = {}, atendimentos, meses, stories }: DadosDoPdf) {
  const { total, antes, assuntos, horas, colunas, temReserva, analise: a, leituras } = painel;
  const escolhida = franquia.unidades.find((u) => u.id === unidadeId);
  const nome = soLetras(escolhida?.nome ?? franquia.nome);
  const mostradas = escolhida ? [escolhida] : franquia.unidades.slice(0, 3);
  const cl = a?.clientes;
  const taxa = taxaDeResposta(total), fora = foraDoHorario(total);
  const pico = horas.indexOf(Math.max(...horas));
  const maiorAssunto = Math.max(1, ...assuntos.map((x) => x.total)), maiorReserva = Math.max(1, ...colunas.map((c) => c.reservas));
  const medidas = a ? soma(a.rapidez.map((x) => x.total)) : 0, doBot = a ? soma(a.origem.map((x) => x.total)) : 0;
  const temas = (a?.temas ?? []).filter((x) => x.total >= 2).slice(0, 8);
  const maiorNaSerie = Math.max(1, ...(a?.unidades.flatMap((u) => u.serie) ?? []));
  const janela = a?.clientesSo30Dias ? " nos últimos 30 dias" : "";
  const umDia = painel.de === painel.ate;
  const periodo = umDia ? dataCurta(painel.de) : `${dataCurta(painel.de)} a ${dataCurta(painel.ate)}`;
  const variacao = antes && antes.mensagens >= 5 ? Math.round(((total.mensagens - antes.mensagens) / antes.mensagens) * 100) : null;

  const folha = (titulo: string, conteudo: ReactNode) => (
    <Page key={titulo} size="A4" style={s.folha}>
      <Svg fixed style={{ position: "absolute", top: 0, left: 0 }} width={595} height={842} viewBox="0 0 595 842">
        <Defs>
          <RadialGradient id="luz1" cx="0.05" cy="0" r="0.5"><Stop offset="0" stopColor="#4f46e5" stopOpacity={0.42} /><Stop offset="1" stopColor="#4f46e5" stopOpacity={0} /></RadialGradient>
          <RadialGradient id="luz2" cx="1" cy="1" r="0.5"><Stop offset="0" stopColor="#7c3aed" stopOpacity={0.24} /><Stop offset="1" stopColor="#7c3aed" stopOpacity={0} /></RadialGradient>
        </Defs>
        <Rect x={0} y={0} width={595} height={842} fill="url(#luz1)" />
        <Rect x={0} y={0} width={595} height={842} fill="url(#luz2)" />
      </Svg>
      <View fixed style={[s.linha, { position: "absolute", top: 26, left: 32, right: 32 }]}>
        {mostradas.map((u, i) => (
          <View key={u.id} style={{ width: 34, height: 34, borderRadius: 17, marginLeft: i ? -10 : 0, backgroundColor: "#312e81", borderWidth: 2, borderColor: COR.fundo, alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
            {fotos[u.id] ? <Image src={fotos[u.id]} style={{ width: 30, height: 30, borderRadius: 15 }} /> : <Text style={{ fontSize: 13, fontWeight: 600, color: "#e0e7ff" }}>{(soLetras(u.nome) || "A").charAt(0).toUpperCase()}</Text>}
          </View>
        ))}
        <View style={{ marginLeft: 10, flex: 1 }}>
          <Text style={{ fontSize: 13, fontWeight: 600, color: COR.claro, maxLines: 1, textOverflow: "ellipsis" }}>{nome}</Text>
          <Text style={{ fontSize: 9, color: COR.fraco, marginTop: 2 }}>{periodo}</Text>
        </View>
      </View>
      <View fixed style={[s.linha, { position: "absolute", bottom: 20, left: 32, right: 32, justifyContent: "space-between" }]}>
        <Text style={{ fontSize: 8, color: COR.fraco }}>AutoMesa</Text>
        <Text style={{ fontSize: 8, color: COR.fraco }} render={({ pageNumber, totalPages }) => `${pageNumber} de ${totalPages}`} />
      </View>
      <Text style={s.titulo}>{titulo}</Text>
      {conteudo}
    </Page>
  );

  const folhas = [folha("Resumo", (
    <View>
      <View style={[s.bloco, { padding: 0, backgroundColor: "#141326", borderColor: "#2e2d52", borderRadius: 20 }]}>
        <View style={{ padding: 18 }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
            <View>
              <Text style={{ fontSize: 11 }}>Mensagens recebidas</Text>
              <Text style={{ fontSize: 50, fontWeight: 600, color: COR.claro, lineHeight: 1.1 }}>{n(total.mensagens)}</Text>
              <Text style={{ fontSize: 11 }}>{`${conta(total.respondidas, "respondida", "respondidas")} pelo bot`}</Text>
            </View>
            {variacao !== null ? <View style={{ alignItems: "flex-end" }}><Text style={{ fontSize: 16, fontWeight: 600, color: COR.claro }}>{`${variacao > 0 ? "+" : ""}${variacao}%`}</Text><Text style={{ fontSize: 9, color: COR.fraco, marginTop: 3 }}>sobre o período anterior</Text></View> : null}
          </View>
          {total.mensagens > 0 ? <Movimento painel={painel} /> : <Text style={{ marginTop: 14 }}>Nenhuma mensagem neste período.</Text>}
        </View>
        {total.mensagens > 0 ? (
          <View style={{ flexDirection: "row", borderTopWidth: 1, borderTopColor: "#2e2d52" }}>
            {[{ v: n(total.pessoas), r: "pessoas chamaram" }, { v: duracao(tempoMedio(total)), r: "para responder, em média" }, { v: n(total.nao_soube), r: total.nao_soube === 1 ? "pergunta sem resposta pronta" : "perguntas sem resposta pronta" }].map((x, i) => (
              <View key={x.r} style={{ flex: 1, paddingVertical: 13, paddingHorizontal: 18, borderLeftWidth: i ? 1 : 0, borderLeftColor: "#2e2d52" }}>
                <Text style={{ fontSize: 22, fontWeight: 600, color: COR.claro }}>{x.v}</Text><Text style={{ fontSize: 9, color: COR.fraco, marginTop: 2 }}>{x.r}</Text>
              </View>
            ))}
          </View>
        ) : null}
      </View>
      {total.mensagens > 0 ? <Text style={{ fontSize: 13, lineHeight: 1.5, color: "#ececf4", marginTop: 18, marginBottom: 18 }}>{soLetras(resumirPainel(painel))}</Text> : null}
      {a && a.horasPoupadas > 0 ? (
        <View style={[s.bloco, s.linha, { backgroundColor: "#1a1938", borderColor: "#34326a", marginBottom: 12 }]} wrap={false}>
          <Text style={{ fontSize: 54, fontWeight: 600, color: COR.claro, lineHeight: 1, marginTop: -8 }}>{n(a.horasPoupadas)}</Text>
          <View style={{ marginLeft: 14, flex: 1 }}>
            <Text style={{ fontSize: 16, fontWeight: 600, color: COR.claro }}>{a.horasPoupadas === 1 ? "hora economizada da equipe" : "horas economizadas da equipe"}</Text>
            <Text style={s.apoio}>{`Contando ${MINUTOS_POR_ATENDIMENTO} minutos por atendimento. Cada mensagem respondida pelo bot conta como um.`}</Text>
          </View>
        </View>
      ) : null}
      {temReserva ? (
        <View style={[s.bloco, { flexDirection: "row", alignItems: "flex-end", backgroundColor: "#0d1d1b", borderColor: "#1b3a34" }]} wrap={false}>
          {[{ v: total.reservas, r: total.reservas === 1 ? "reserva feita" : "reservas feitas", p: total.reservas_pessoas }, { v: total.proximas, r: "nos próximos 7 dias", p: total.proximas_pessoas }].map((x) => (
            <View key={x.r} style={{ width: 112 }}>
              <Text style={{ fontSize: 30, fontWeight: 600, color: COR.claro, lineHeight: 1.1 }}>{n(x.v)}</Text>
              <Text style={{ fontSize: 9.5, marginTop: 3 }}>{x.r}</Text><Text style={{ fontSize: 9.5, color: COR.fraco }}>{`para ${conta(x.p, "pessoa", "pessoas")}`}</Text>
            </View>
          ))}
          {colunas.length > 1 && total.reservas > 0 ? (
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: "row", alignItems: "flex-end", height: 42 }}>
                {colunas.map((c) => <View key={c.chave} style={{ flex: 1, marginRight: 1.5, borderTopLeftRadius: 2, borderTopRightRadius: 2, backgroundColor: c.reservas ? COR.verde : "#24403a", height: c.reservas ? Math.max(5, (c.reservas / maiorReserva) * 42) : 1.5 }} />)}
              </View>
              <View style={{ flexDirection: "row", justifyContent: "space-between", marginTop: 4 }}><Text style={{ fontSize: 8, color: COR.fraco }}>{colunas[0].curto}</Text><Text style={{ fontSize: 8, color: COR.fraco }}>{colunas[colunas.length - 1].curto}</Text></View>
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  ))];

  // As horas economizadas já aparecem grandes no Resumo.
  const escritas = leituras.filter((l) => l.chave !== "horas").slice(0, 8);
  if (total.mensagens > 0) {
    if (escritas.length > 0) folhas.push(folha("O que os números estão dizendo", (
      <View>
        {escritas.filter((_, i) => i % 2 === 0).map((primeira, k) => <Fila key={primeira.chave}>{escritas.slice(k * 2, k * 2 + 2).map((l, _, par) => (
          <View key={l.chave} style={[s.bloco, { width: par.length === 1 ? L : 259.5, minHeight: 138, justifyContent: "flex-end" }]} wrap={false}>
            <View style={{ flexGrow: 1, justifyContent: "flex-end", marginBottom: 12 }}><Desenho v={l.visual} /></View>
            <Text style={s.tituloDoBloco}>{soLetras(l.titulo)}</Text>
            <Text style={[s.apoio, { fontSize: 9.5 }]}>{soLetras(l.texto)}</Text>
          </View>
        ))}</Fila>)}
      </View>
    )));

    folhas.push(folha("Clientes", (
      <View>
        {cl && cl.pessoas > 0 ? (
          <Fila>
            <Bloco largura={300} titulo={`${conta(cl.pessoas, "pessoa chamou", "pessoas chamaram")}${janela}`} apoio="Quem só mandou foto, áudio ou reação fica fora da primeira linha, porque não fez pergunta.">
              {[
                { r: "Escreveram e tiveram resposta", v: cl.atendidas, de: cl.escreveram, cor: COR.indigo }, { r: "Marcaram a casa nos Stories", v: cl.marcaram, de: cl.pessoas, cor: "#a5b4fc" },
                { r: "Já tinham chamado em outro dia", v: cl.voltaram, de: cl.pessoas, cor: "#a5b4fc" }, ...(temReserva ? [{ r: "Fizeram reserva pelo Direct", v: cl.reservaram, de: cl.pessoas, cor: COR.verde }] : []),
              ].map((x) => (
                <View key={x.r} style={{ marginBottom: 13 }}>
                  <View style={{ flexDirection: "row", alignItems: "flex-end", marginBottom: 5 }}>
                    <Text style={{ flex: 1 }}>{x.r}</Text><Text style={{ fontSize: 15, fontWeight: 600, color: COR.claro, marginRight: 6 }}>{`${Math.round((x.v / Math.max(1, x.de)) * 100)}%`}</Text><Text style={{ fontSize: 9, color: COR.fraco }}>{`${n(x.v)} de ${n(x.de)}`}</Text>
                  </View>
                  <Barra parte={x.v / Math.max(1, x.de)} cor={x.cor} />
                </View>
              ))}
            </Bloco>
            <Bloco largura={219} titulo="Tamanho das conversas" apoio={`Mensagens que cada pessoa mandou${janela}.`}>
              <Faixa itens={cl.tamanhos.map((t, i) => ({ ...t, rotulo: i ? `${t.rotulo} mensagens` : t.rotulo }))} total={cl.pessoas} comNumero />
            </Bloco>
          </Fila>
        ) : null}
        <Fila>
          {a && !umDia ? <Bloco largura={344} titulo={`${DIAS_DA_SEMANA[diaMaisCheio(a.semana)]} é o dia com mais mensagens`} apoio="Cada linha é um dia da semana, cada quadradinho é uma hora. Quanto mais claro, mais mensagens."><MapaDaSemana semana={a.semana} /></Bloco> : null}
          <Bloco largura={a && !umDia ? 175 : L} titulo={`O pico é das ${pico}h às ${(pico + 1) % 24}h`} apoio="O fim de semana inteiro conta como fora do horário."><View style={{ marginHorizontal: a && !umDia ? -10 : 0 }}><Relogio horas={horas} fora={fora} /></View></Bloco>
        </Fila>
      </View>
    )));

    const comBolhas = Boolean(a && a.produtos.length > 2);
    folhas.push(folha("Assuntos", (
      <View>
        <Fila>
          <Bloco largura={comBolhas ? 259.5 : L} titulo={assuntos[0] ? `${ASSUNTO_DE[assuntos[0].chave]} é o que mais perguntam` : "O que as pessoas perguntam"} apoio={`Quantas conversas tocaram em cada assunto.${a && Object.keys(a.tendencia).length ? " A porcentagem é a mudança sobre o período anterior." : ""}`}>
            {assuntos.length === 0 ? <Text>Ainda não deu para identificar assuntos neste período.</Text> : assuntos.map((x, i) => (
              <View key={x.chave} style={{ height: 30, borderRadius: 8, backgroundColor: "#1a1a28", marginBottom: 5, flexDirection: "row", alignItems: "center", paddingHorizontal: 10, overflow: "hidden" }}>
                <View style={{ position: "absolute", top: 0, bottom: 0, left: 0, width: `${Math.max(3, (x.total / maiorAssunto) * 100)}%`, backgroundColor: i === 0 ? COR.indigo : "#35346e", borderRadius: 6 }} />
                <Text style={{ flex: 1, color: COR.claro }}>{x.rotulo}</Text>
                {a?.tendencia[x.chave] !== undefined ? <Text style={{ fontSize: 9, marginRight: 8 }}>{`${a.tendencia[x.chave] > 0 ? "+" : ""}${a.tendencia[x.chave]}%`}</Text> : null}
                <Text style={s.forte}>{n(x.total)}</Text>
              </View>
            ))}
          </Bloco>
          {a && comBolhas ? <Bloco largura={259.5} titulo="Produtos mais citados" apoio="Em quantas conversas cada um apareceu."><View style={{ flexGrow: 1, alignItems: "center", justifyContent: "center" }}><Bolhas itens={a.produtos.slice(0, 10)} /></View></Bloco> : null}
        </Fila>
        {temas.length > 0 ? (
          <Bloco titulo="Também apareceu nas conversas" apoio="Datas, pedidos especiais e contatos que não são de cliente comprando.">
            <View style={{ flexDirection: "row", flexWrap: "wrap" }}>
              {temas.map((x) => <View key={x.chave} style={{ width: "25%", paddingRight: 10, marginBottom: 10 }}><View style={{ borderTopWidth: 1, borderTopColor: "#3a3a55", paddingTop: 7 }}><Text style={{ fontSize: 20, fontWeight: 600, color: COR.claro }}>{n(x.total)}</Text><Text style={{ fontSize: 9, marginTop: 2 }}>{x.rotulo}</Text></View></View>)}
            </View>
          </Bloco>
        ) : null}
      </View>
    )));

    folhas.push(folha("Respostas", (
      <View>
        <Fila>
          <Bloco largura={259.5} titulo="Quanto o bot respondeu sozinho" apoio="Das mensagens que pediam resposta.">
            <View style={[s.linha, { flexGrow: 1 }]}>
              <Svg width={100} height={100} viewBox="0 0 120 120">
                <Circle cx={60} cy={60} r={52} fill="none" stroke="#232336" strokeWidth={11} />
                {taxa ? <Path d={arco(taxa)} fill="none" stroke={COR.indigo} strokeWidth={11} strokeLinecap="round" /> : null}
                <Text x={60} y={70} textAnchor="middle" style={{ fontFamily: "Outfit", fontSize: 29, fontWeight: 600 }} fill={COR.claro}>{porcento(taxa)}</Text>
              </Svg>
              <View style={{ marginLeft: 16, flex: 1 }}>
                {[{ r: "Respondidas pelo bot", v: total.respondidas_det, cor: COR.indigo }, { r: "Sem resposta automática", v: semResposta(total), cor: "#d97706" }, { r: "Marcações, fotos e áudios", v: total.sem_texto, cor: "#737380" }].map((d, i) => (
                  <View key={d.r} style={{ flexDirection: "row", marginTop: i ? 9 : 0 }}><View style={{ width: 7, height: 7, borderRadius: 3.5, backgroundColor: d.cor, marginTop: 5, marginRight: 7 }} /><View style={{ flex: 1 }}><Text style={{ fontSize: 13, fontWeight: 600, color: COR.claro }}>{n(d.v)}</Text><Text style={{ fontSize: 8.5, color: COR.fraco }}>{d.r}</Text></View></View>
                ))}
              </View>
            </View>
          </Bloco>
          {a && medidas > 0 ? <Bloco largura={259.5} titulo={`${Math.round(((a.rapidez[0].total + a.rapidez[1].total) / medidas) * 100)}% em até 20 segundos`} apoio={`Quanto o cliente espera pela resposta. A média é ${duracao(tempoMedio(total))}.`}><Faixa itens={a.rapidez} total={medidas} /></Bloco> : null}
        </Fila>
        <Fila>
          {[{ v: porcento(fora), r: "das respostas saíram à noite, cedo ou no fim de semana" }, { v: n(total.nao_soube), r: total.nao_soube === 1 ? "pergunta ficou sem resposta pronta" : "perguntas ficaram sem resposta pronta" }].map((x) => (
            <View key={x.r} style={[s.bloco, { width: 259.5, backgroundColor: "#171630", borderColor: "#2e2d52" }]}><Text style={{ fontSize: 34, fontWeight: 600, color: COR.claro, lineHeight: 1.1 }}>{x.v}</Text><Text style={{ marginTop: 4 }}>{x.r}</Text></View>
          ))}
        </Fila>
        {a && a.origem.length > 1 ? (
          <Bloco titulo="De onde vieram as respostas">
            {a.origem.map((x) => (
              <View key={x.rotulo} style={[s.linha, { marginBottom: 10 }]}><Text style={{ width: 150 }}>{x.rotulo}</Text><View style={{ flex: 1 }}><Barra parte={x.total / doBot} /></View><Text style={[s.forte, { width: 44, textAlign: "right" }]}>{`${Math.round((x.total / doBot) * 100)}%`}</Text><Text style={{ width: 40, textAlign: "right", color: COR.fraco }}>{n(x.total)}</Text></View>
            ))}
          </Bloco>
        ) : null}
      </View>
    )));

    if (!escolhida && franquia.unidades.length > 1) {
      folhas.push(folha("Unidades", (
        <View>
        <View style={{ flexDirection: "row", flexWrap: "wrap", justifyContent: "space-between" }}>
          {montarMedidas(painel).filter((m) => m.chave !== "mensagens").map((m) => {
            const maior = Math.max(1, m.media?.valor ?? 0, ...m.itens.map((i) => i.valor ?? 0));
            const lista = [...m.itens].sort((x, y) => (x.valor === null ? 1 : y.valor === null ? -1 : m.menorMelhor ? x.valor - y.valor : y.valor - x.valor));
            return (
              <View key={m.chave} style={{ marginBottom: 12 }}>
                <Bloco largura={259.5} titulo={m.rotulo} apoio={`${m.explica}${lista.length > 6 ? " As 6 primeiras." : ""}`}>
                  {lista.slice(0, 6).map((i, k) => (
                    <View key={i.id} style={{ marginBottom: 10 }}>
                      <View style={{ flexDirection: "row", marginBottom: 4 }}><Text style={{ flex: 1, maxLines: 1, textOverflow: "ellipsis" }}>{soLetras(i.nome)}</Text><Text style={s.forte}>{i.texto}</Text></View>
                      <Barra parte={(i.valor ?? 0) / maior} cor={k === 0 ? COR.lilas : "#4645a0"} marca={m.media ? m.media.valor / maior : undefined} />
                    </View>
                  ))}
                  {m.media ? <View style={s.linha}><View style={{ width: 1.5, height: 9, backgroundColor: COR.ambar, marginRight: 6 }} /><Text style={{ fontSize: 8.5 }}>{m.media.texto}</Text></View> : null}
                </Bloco>
              </View>
            );
          })}
        </View>
          <Text style={{ fontSize: 18, fontWeight: 600, color: COR.claro, marginTop: 8, marginBottom: 12 }} minPresenceAhead={90}>Unidade por unidade</Text>
          {painel.porUnidade.map((u) => {
            const dela = a?.unidades.find((x) => x.id === u.id), x = u.numeros;
            return (
              <View key={u.id} style={[s.bloco, { marginBottom: 10 }]} wrap={false}>
                <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                  <View style={{ width: 200 }}><Text style={s.tituloDoBloco}>{soLetras(u.nome)}</Text><View style={{ marginTop: 8 }}><Serie valores={dela?.serie ?? []} maior={maiorNaSerie} /></View></View>
                  {[{ v: n(x.mensagens), r: "mensagens" }, { v: n(x.pessoas), r: "pessoas" }, { v: porcento(taxaDeResposta(x)), r: "respondidas" }, { v: duracao(tempoMedio(x)), r: "tempo" }, { v: n(x.nao_soube), r: "não soube" }].map((c) => <View key={c.r}><Text style={{ fontSize: 15, fontWeight: 600, color: COR.claro }}>{c.v}</Text><Text style={{ fontSize: 8, color: COR.fraco, marginTop: 2 }}>{c.r}</Text></View>)}
                </View>
                {dela && dela.assuntos.length > 0 ? <Text style={{ fontSize: 9, marginTop: 9, lineHeight: 1.4 }}>{`O que mais perguntam: ${dela.assuntos.slice(0, 3).map((q) => `${q.rotulo.toLowerCase()} (${q.parte}%)`).join(", ")}.`}</Text> : null}
              </View>
            );
          })}
        </View>
      )));
    }
  }

  const COLUNAS = [44, 44, 52, 62];
  const temHistorico = Boolean(meses?.length || stories?.length);
  if (temHistorico || atendimentos?.length) folhas.push(folha(temHistorico ? "Histórico" : "Quem chamou", (
    <View>
      {meses?.length ? (
        <Bloco titulo="Mês a mês" apoio="O mês atual vai até ontem. A contagem começou em 24/11/2026.">
          {meses.slice(0, 12).map((m, i) => (
            <View key={m.mes} style={[s.linha, { paddingVertical: 9, borderTopWidth: i ? 1 : 0, borderTopColor: COR.linha }]}>
              <Text style={[s.forte, { flex: 1.4 }]}>{mesPorExtenso(m.mes)}</Text>
              {[{ v: m.pessoas, r: m.pessoas === 1 ? "pessoa" : "pessoas" }, { v: m.mensagens, r: m.mensagens === 1 ? "mensagem" : "mensagens" }, ...(temReserva ? [{ v: m.reservas ?? 0, r: m.reservas === 1 ? "reserva" : "reservas" }] : [])].map((c) => <Text key={c.r} style={{ flex: 1, color: COR.fraco }}><Text style={{ fontSize: 13, fontWeight: 600, color: COR.claro }}>{n(c.v)}</Text>{`  ${c.r}`}</Text>)}
            </View>
          ))}
        </Bloco>
      ) : null}
      {stories?.length ? (
        <View style={{ marginTop: 12 }}><Bloco titulo={conta(soma(stories.map((x) => x.total)), "Story publicado", "Stories publicados")} apoio="Por dia, no período.">
          <View style={{ flexDirection: "row", flexWrap: "wrap" }}>{stories.map((x) => <View key={x.dataISO} style={{ width: "20%", paddingRight: 8, marginBottom: 8 }}><View style={{ flexDirection: "row", justifyContent: "space-between", borderTopWidth: 1, borderTopColor: COR.linha, paddingTop: 5 }}><Text style={{ color: COR.fraco }}>{dataCurta(x.dataISO).slice(0, 5)}</Text><Text style={s.forte}>{n(x.total)}</Text></View></View>)}</View>
        </Bloco></View>
      ) : null}
      {atendimentos?.length && temHistorico ? <Text style={{ fontSize: 18, fontWeight: 600, color: COR.claro, marginTop: 22, marginBottom: 12 }} minPresenceAhead={90}>Quem chamou</Text> : null}
      {atendimentos?.length ? <View>
      <View fixed style={[s.linha, { paddingBottom: 6, borderBottomWidth: 1, borderBottomColor: "#3a3a55" }]}>
        <Text style={{ flex: 1, fontSize: 8.5, color: COR.fraco }}>Cliente</Text>
        {["Dia", "Chegou", "Resposta", "Mensagens"].map((t, i) => <Text key={t} style={{ width: COLUNAS[i], fontSize: 8.5, color: COR.fraco, textAlign: "right" }}>{t}</Text>)}
      </View>
      {atendimentos.map((x, i) => {
        const quem = soLetras(x.clienteNome ?? "");
        return (
          <View key={i} wrap={false} style={[s.linha, { height: 21, borderBottomWidth: 0.5, borderBottomColor: COR.linha }]}>
            <Text style={{ flex: 1, maxLines: 1, textOverflow: "ellipsis" }}><Text style={{ color: COR.claro }}>{quem || (x.clienteUsername ? "" : "Cliente")}</Text>{x.clienteUsername ? <Text style={{ color: COR.fraco }}>{`${quem ? "  " : ""}@${soLetras(x.clienteUsername)}`}</Text> : null}</Text>
            {[dataCurta(x.diaISO).slice(0, 5), hora(x.horarioMensagem), hora(x.horarioResposta), n(x.totalMensagens)].map((t, k) => <Text key={k} style={{ width: COLUNAS[k], textAlign: "right" }}>{t}</Text>)}
          </View>
        );
      })}
      </View> : null}
    </View>
  )));

  return <Document title={`Relatório de ${nome}`} author="AutoMesa" language="pt-BR">{folhas}</Document>;
}
