import { describe, expect, it } from "vitest";
import { ehEpocaDeNatal } from "@/lib/natal";
import { dividirRespostaEmMensagens } from "@/lib/respostaAutomatica";

describe("ehEpocaDeNatal (fuso de São Paulo, de 1 a 24 de dezembro)", () => {
  const casos: [string, boolean][] = [
    ["2026-11-30T12:00:00-03:00", false],
    ["2026-12-01T00:00:00-03:00", true],
    ["2026-12-09T15:00:00-03:00", true],
    ["2026-12-24T23:59:00-03:00", true],
    ["2026-12-25T00:01:00-03:00", false],
    ["2026-12-25T02:30:00Z", true], // ainda 24/12 à noite em São Paulo
    ["2026-12-25T03:30:00Z", false],
    ["2027-01-02T12:00:00-03:00", false],
    ["2027-12-10T12:00:00-03:00", true], // volta no ano seguinte
  ];
  for (const [data, esperado] of casos) {
    it(`${data} -> ${esperado}`, () => expect(ehEpocaDeNatal(new Date(data))).toBe(esperado));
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
