import { describe, expect, it } from "vitest";
import { montarInstrucaoSobreDiaEHora } from "../respostaAutomatica";

describe("instrução de dia e hora para o Gemini", () => {
  it("informa domingo no fuso de São Paulo", () => {
    // 2026-12-13 15:00 UTC = domingo 12:00 em São Paulo
    const t = montarInstrucaoSobreDiaEHora(new Date("2026-12-13T15:00:00Z"));
    expect(t).toContain("domingo");
    expect(t).toContain("12:00");
    expect(t).toContain("13/12/2026");
  });
  it("usa o dia local, não o UTC (madrugada de segunda em UTC ainda é domingo em SP)", () => {
    const t = montarInstrucaoSobreDiaEHora(new Date("2026-12-14T01:30:00Z"));
    expect(t).toContain("domingo");
  });
});
