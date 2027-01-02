import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToBuffer } from "@react-pdf/renderer";
import { RelatorioPdf, soLetras } from "@/lib/pdf/RelatorioPdf";
import { corpoDoRelatorio, enviarRelatorioPorEmail } from "@/lib/email";
import { montarAnalise, escreverLeituras, type DadosDeAnalise } from "@/lib/analises";
import { somar, type Franquia, type Painel } from "@/lib/franquia";

const franquia: Franquia = { id: "f", nome: "Rede <Teste> 🍰", unidades: ["a", "b"].map((id) => ({ id, nome: `Unidade ${id.toUpperCase()}`, username: null, ativa: true, foto: null })) };
const montar = (mensagens: number): Painel => {
  const total = { ...somar([]), pessoas: mensagens / 2, mensagens, respondidas: mensagens / 2, mensagens_det: mensagens, respondidas_det: mensagens / 2, respondidas_fora: 10, tempo_soma: 500, tempo_qtd: 50, reservas: 4, reservas_pessoas: 9 };
  const p = {
    periodo: "7", de: "2026-12-27", ate: "2027-01-02", total, antes: null, temReserva: true, primeiroDia: "2026-11-24", primeiroDetalhe: "2026-12-04", antesTemDetalhe: false, analise: null, leituras: [],
    porUnidade: franquia.unidades.map((u) => ({ ...u, numeros: total })), assuntos: mensagens ? [{ chave: "precos", rotulo: "Preços e promoções", total: 20 }] : [], horas: Array.from({ length: 24 }, (_, h) => (mensagens ? h : 0)),
    colunas: ["27", "28", "29"].map((d) => ({ chave: `2026-12-${d}`, curto: `${d}/12`, rotulo: `${d}/12`, mensagens, respondidas: mensagens / 2, reservas: 1 })),
  } as Painel;
  const dados: DadosDeAnalise = { clientes: [{ account_id: "a", pessoas: 50, atendidas: 40, marcaram: 4, so_midia: 5, voltaram: 6, reservaram: 7, c1: 20, c2: 20, c4: 8, c10: 2 }], origem: { ia: 30, reserva: 20, palavra_chave: 0, midia: 1 }, dias: [["a", "2026-12-28", 9]], semana: [[0, 18, 9]], assuntos: [["a", "precos", 20]], itens: { bolo: 9, torta: 5, cookie: 3, natal: 6 }, rapidez: { ate10: 30, ate20: 20 } };
  p.analise = montarAnalise(dados, p, null);
  p.leituras = escreverLeituras(p, p.analise);
  return p;
};
const ehPdf = (b: Buffer) => b.subarray(0, 5).toString() === "%PDF-";

describe("relatório em PDF", () => {
  it("monta com tudo, com uma unidade só, sem a análise e sem nenhuma mensagem", async () => {
    const painel = montar(100);
    const lista = [{ clienteNome: "𝓜aria Teste 🌸", clienteUsername: "maria.teste", diaISO: "2027-01-01", horarioMensagem: null, horarioResposta: "2027-01-01T12:00:00Z", totalMensagens: 2, teveErro: false }];
    for (const el of [
      <RelatorioPdf key="1" franquia={franquia} painel={painel} atendimentos={lista as never} meses={[{ mes: "2026-12-01", pessoas: 1, mensagens: 2, reservas: null, reservas_pessoas: null }]} stories={[{ dataISO: "2027-01-01", total: 3 }]} />,
      <RelatorioPdf key="2" franquia={franquia} painel={painel} unidadeId="b" />,
      <RelatorioPdf key="3" franquia={franquia} painel={{ ...painel, analise: null, leituras: [] }} />,
      <RelatorioPdf key="4" franquia={franquia} painel={montar(0)} />,
    ]) expect(ehPdf(await renderToBuffer(el))).toBe(true);
  }, 20000);
  it("nome enfeitado vira letra comum e emoji sai", () => {
    expect(soLetras("𝓜aria 🌸 da Conceição")).toBe("Maria da Conceição");
  });
});

describe("e-mail do relatório", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
  it("leva o PDF em anexo e não deixa o nome da conta virar HTML", async () => {
    vi.stubEnv("RESEND_API_KEY", "chave-de-teste");
    const envio = vi.fn(async (_url: string, _o: { body: string }) => new Response("{}"));
    vi.stubGlobal("fetch", envio);
    const r = await enviarRelatorioPorEmail(["dono@exemplo.com"], { pdf: Buffer.from("%PDF-x"), painel: montar(100), nome: franquia.nome, arquivo: "Relatorio.pdf" });
    expect(r).toEqual({ sucesso: true });
    const corpo = JSON.parse(envio.mock.calls[0][1].body);
    expect(corpo.attachments).toEqual([{ filename: "Relatorio.pdf", content: Buffer.from("%PDF-x").toString("base64") }]);
    expect(corpo.html).toContain("Rede &lt;Teste&gt;");
  });
  it("sem mensagens no período, não inventa economia", () => {
    expect(corpoDoRelatorio("Casa", "período", montar(0))).not.toContain("economizadas");
  });
});
