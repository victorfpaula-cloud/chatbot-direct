import { describe, expect, it } from "vitest";
import { montarInstrucaoDeConversa, semFrasePronta, tirarFormatacao, tomDeVozNaConversa } from "../conversaNatural";

const TOM = "Jovem e leve.\r\n\r\nNosso jargão é: A melhor mesa do bairro. (Use as vezes que possível sem exagerar)\r\nSem formalidade.";

describe("conversa natural", () => {
  it("o jargão some do tom depois de usado, mesmo com negrito, e volta em conversa nova", () => {
    expect(tomDeVozNaConversa(TOM, ["Abrimos às 18h!"])).toEqual({ tom: TOM, jargaoProibido: null });
    const depois = tomDeVozNaConversa(TOM, ["Vem pra **melhor mesa do bairro**!"]);
    expect(depois.jargaoProibido).toBe("melhor mesa do bairro");
    expect(depois.tom).toContain("Jovem e leve.");
    expect(depois.tom).toContain("Sem formalidade.");
    expect(depois.tom).not.toMatch(/melhor mesa/);
  });
  it("tom sem jargão ou vazio não muda", () => {
    expect(tomDeVozNaConversa("Elegante.", ["Elegante"])).toEqual({ tom: "Elegante.", jargaoProibido: null });
    expect(tomDeVozNaConversa(null, [])).toEqual({ tom: null, jargaoProibido: null });
  });
  it("cumprimento depende de quando foi a última conversa", () => {
    const agora = new Date("2026-12-30T15:00:00Z");
    const ha = (horas: number) => new Date(agora.getTime() - horas * 3_600_000);
    expect(montarInstrucaoDeConversa(ha(1), null, agora)).toMatch(/NÃO cumprimente de novo/);
    expect(montarInstrucaoDeConversa(ha(48), null, agora)).toMatch(/faz tempo/);
    expect(montarInstrucaoDeConversa(null, null, agora)).toMatch(/primeira mensagem/);
    expect(montarInstrucaoDeConversa(ha(1), "melhor mesa", agora)).toMatch(/"melhor mesa"\) já foi usada/);
  });
  it("tira os símbolos que o Instagram não formata e não mexe no resto", () => {
    expect(tirarFormatacao("- **Individual:** R$ 145\n# Bolos\n* Casal")).toBe("- Individual: R$ 145\nBolos\n- Casal");
    const intacto = "Promoção *hoje*, 2 * 3 = 6\nhttps://x.com/a_b?c=1#d";
    expect(tirarFormatacao(intacto)).toBe(intacto);
  });
  it("tira das regras só o exemplo de frase pronta", () => {
    const antes = "Redirecione com simpatia. \r\nExemplo: \"Boa pergunta, mas esse assunto esta fora do meu conhecimento! 😄 \r\nPosso te ajudar. É só falar!\"\r\n\r\nNUNCA anote pedidos.";
    const depois = semFrasePronta(antes);
    expect(depois).not.toMatch(/conhecimento|Exemplo/);
    expect(depois).toMatch(/^Redirecione com simpatia\.[\s\S]*NUNCA anote pedidos\.$/);
    const outras = "Exemplo: \"Oi, tudo bem?\"\nNunca fale de política.";
    expect(semFrasePronta(outras)).toBe(outras);
  });
  it("ensina o que fazer quando a informação não existe", () => {
    const texto = montarInstrucaoDeConversa(null, null, new Date());
    for (const trecho of ["formas de pagamento", "Pedido já feito", "falar com uma pessoa", "Nunca invente"]) expect(texto).toContain(trecho);
  });
});

it("tira a linha de separador --- que sobrava antes do link", () => {
  expect(tirarFormatacao("Veja aqui:\n---\nhttps://exemplo.com.br/unidades/")).toBe("Veja aqui:\nhttps://exemplo.com.br/unidades/");
});
