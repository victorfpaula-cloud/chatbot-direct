import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { abreComVideo, ehAbertura } from "../aberturaDoApp";
import { hojeEmSaoPauloISO } from "../datas";

const cabecalhos = (referer?: string) =>
  new Headers({ host: "app.exemplo", ...(referer ? { referer } : {}) });

describe("abertura do app da equipe", () => {
  it("vídeo só na primeira abertura do dia", () => {
    expect(abreComVideo(cabecalhos(), undefined)).toBe(true);
    expect(abreComVideo(cabecalhos(), "2020-01-01")).toBe(true);
    expect(abreComVideo(cabecalhos(), hojeEmSaoPauloISO())).toBe(false);
  });

  it("trocar de tela dentro do app nunca toca o vídeo", () => {
    expect(abreComVideo(cabecalhos("https://app.exemplo/reservas/antigas"), undefined)).toBe(false);
    expect(abreComVideo(cabecalhos("https://app.exemplo/contas"), undefined)).toBe(true);
    expect(abreComVideo(cabecalhos("https://outro.exemplo/reservas"), undefined)).toBe(true);
    expect(abreComVideo(cabecalhos("isto não é um endereço"), undefined)).toBe(true);
  });

  it("sem tela de carregando na raiz: ela adiaria o aviso de conta pausada", () => {
    expect(existsSync("src/app/loading.tsx")).toBe(false);
  });
});

describe("ehAbertura", () => {
  const de = (referer?: string) => new Headers({ host: "automesa.com.br", ...(referer ? { referer } : {}) });
  it("abrir o app é abertura, mesmo com o vídeo do dia já visto; trocar de tela não", () => {
    expect(ehAbertura(de())).toBe(true);
    expect(ehAbertura(de("https://outro.site/x"))).toBe(true);
    expect(ehAbertura(de("https://automesa.com.br/reservas/futuras"))).toBe(false);
  });
});
