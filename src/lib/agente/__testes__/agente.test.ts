import { describe, it, expect } from "vitest";
import { gerarChave, hashChave, extrairChave, REGEX_CHAVE } from "../chaves";
import { FERRAMENTAS, validarCampos } from "../ferramentas";

describe("chaves do agente", () => {
  it("gera chave no formato e hash estável", () => {
    const k = gerarChave();
    expect(REGEX_CHAVE.test(k.chave)).toBe(true);
    expect(k.hash).toBe(hashChave(k.chave));
    expect(k.prefixo).toBe(k.chave.slice(0, 7));
  });
  it("extrai de Bearer e x-api-key, rejeita lixo", () => {
    const k = gerarChave().chave;
    expect(extrairChave(new Request("http://x", { headers: { authorization: `Bearer ${k}` } }))).toBe(k);
    expect(extrairChave(new Request("http://x", { headers: { "x-api-key": k } }))).toBe(k);
    expect(extrairChave(new Request("http://x", { headers: { authorization: "Bearer abc" } }))).toBeNull();
  });
});

describe("ferramentas do agente", () => {
  it("nunca expõe exclusão de conta nem token", () => {
    const nomes = FERRAMENTAS.map((f) => f.name);
    expect(nomes.some((n) => /excluir_conta|apagar_conta|deletar_conta/.test(n))).toBe(false);
    expect(JSON.stringify(FERRAMENTAS.map((f) => f.description))).not.toMatch(/access_token/);
  });
  it("validarCampos aceita parcial e barra campo/tipo inválido", () => {
    expect(validarCampos({ tom_de_voz: "oi" }).ok).toBe(true);
    expect(validarCampos({ access_token: "x" }).ok).toBe(false);
    expect(validarCampos({ reserva_habilitada: "sim" }).ok).toBe(false);
    expect(validarCampos({}).ok).toBe(false);
  });
});
