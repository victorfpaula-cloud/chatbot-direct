import { describe, expect, it } from "vitest";
import { ehEpocaDeAnoNovo } from "@/lib/anoNovo";
import { dividirRespostaEmMensagens } from "@/lib/respostaAutomatica";

describe("ehEpocaDeAnoNovo (fuso de São Paulo, de 26/12 a 3/01)", () => {
  const casos: [string, boolean][] = [
    ["2026-12-24T12:00:00-03:00", false],
    ["2026-12-25T23:59:00-03:00", false],
    ["2026-12-26T00:01:00-03:00", true],
    ["2026-12-31T23:59:00-03:00", true],
    ["2027-01-01T23:59:00-03:00", true],
    ["2027-01-03T23:59:00-03:00", true],
    ["2027-01-04T02:30:00Z", true], // ainda 3/01 à noite em São Paulo
    ["2027-01-04T03:30:00Z", false],
    ["2027-12-30T12:00:00-03:00", true], // volta no ano seguinte
  ];
  for (const [data, esperado] of casos) {
    it(`${data} -> ${esperado}`, () => expect(ehEpocaDeAnoNovo(new Date(data))).toBe(esperado));
  }
});

describe("dividirRespostaEmMensagens (link em mensagem separada)", () => {
  it("sem separador devolve a resposta inteira como uma parte", () => {
    expect(dividirRespostaEmMensagens("Olá, tudo bem?")).toEqual(["Olá, tudo bem?"]);
  });
  it("separa o link na linha depois de ---", () => {
    expect(dividirRespostaEmMensagens("Explicação.\n---\nhttps://exemplo.com/unidades/")).toEqual([
      "Explicação.",
      "https://exemplo.com/unidades/",
    ]);
  });
  it("aceita espaços ao redor do separador e fechamento depois do link", () => {
    expect(dividirRespostaEmMensagens("Texto\n  ---  \nhttps://x.com\n\nA felicidade mora aqui!")).toEqual([
      "Texto",
      "https://x.com\n\nA felicidade mora aqui!",
    ]);
  });
  it("não cria partes vazias e não separa travessão no meio da frase", () => {
    expect(dividirRespostaEmMensagens("A --- B")).toEqual(["A --- B"]);
    expect(dividirRespostaEmMensagens("\n---\n")).toEqual([]);
  });
});
