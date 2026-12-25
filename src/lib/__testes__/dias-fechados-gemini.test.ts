import { describe, it, expect } from "vitest";
import { montarAvisoDeFechadoAgora, montarInstrucaoDeDiasFechados } from "../diasFechadosGemini";

const agora = new Date("2026-12-21T15:00:00Z");

describe("montarInstrucaoDeDiasFechados", () => {
  it("lista dias da semana e datas futuras, ignora passadas", () => {
    const t = montarInstrucaoDeDiasFechados(
      { reserva_habilitada: true, reserva_modo: "periodo", reserva_dias_fechados: [0, 1], reserva_datas_bloqueadas: "10/12/2026, 25/12/2026, 01/01/2027" },
      agora
    );
    expect(t).toContain("domingo, segunda-feira");
    expect(t).toContain("25/12/2026 (sexta-feira)");
    expect(t).toContain("01/01/2027");
    expect(t).not.toContain("10/12/2026");
  });
  it("modo horário usa dias inativos", () => {
    const h = [1, 2, 3, 4, 5, 6].map((dia) => ({ dia, ativo: true, inicio: "10:00", fim: "22:00" }));
    expect(montarInstrucaoDeDiasFechados({ reserva_habilitada: true, reserva_modo: "horario", reserva_horarios: h }, agora)).toContain("domingo");
  });
  it("vazio sem reserva ou sem fechamentos", () => {
    expect(montarInstrucaoDeDiasFechados({ reserva_habilitada: false }, agora)).toBe("");
    expect(montarInstrucaoDeDiasFechados({ reserva_habilitada: true, reserva_modo: "periodo" }, agora)).toBe("");
    expect(montarInstrucaoDeDiasFechados(null, agora)).toBe("");
  });
});

describe("montarAvisoDeFechadoAgora", () => {
  const casa = { reserva_habilitada: true, reserva_modo: "periodo", reserva_dias_fechados: [], reserva_datas_bloqueadas: "24/12/2026, 25/12/2026, 31/12/2026, 01/01/2027" };
  const aviso = (config: any, quando: string) => montarAvisoDeFechadoAgora(config, new Date(quando));

  it("hoje fechado: diz a data de hoje, a de amanhã e quando volta", () => {
    const t = aviso(casa, "2026-12-24T21:12:00Z");
    expect(t).toContain("HOJE, 24/12/2026 (quinta-feira), ESTAMOS FECHADOS O DIA TODO");
    expect(t).toContain("Amanhã, 25/12/2026 (sexta-feira), também não abrimos");
    expect(t).toContain("26/12/2026 (sábado)");
  });
  it("usa o dia de São Paulo, não o do servidor", () => {
    expect(aviso(casa, "2026-12-26T02:30:00Z")).toContain("HOJE, 25/12/2026"); // 23h30 do dia 25
    expect(aviso(casa, "2026-12-26T03:30:00Z")).toBe(""); // 0h30 do dia 26
  });
  it("só amanhã fechado: não diz que hoje está fechado", () => {
    const t = aviso(casa, "2026-12-30T15:00:00Z");
    expect(t).toContain("AMANHÃ, 31/12/2026 (quinta-feira), NÃO ABRIMOS");
    expect(t).toContain("02/01/2027 (sábado)");
    expect(t).not.toContain("HOJE");
  });
  it("pula o dia da semana sempre fechado e aceita conta sem reserva", () => {
    expect(aviso({ ...casa, reserva_dias_fechados: [6, 0] }, "2026-12-25T15:00:00Z")).toContain("28/12/2026 (segunda-feira)");
    expect(aviso({ reserva_habilitada: false, reserva_datas_bloqueadas: "25/12/2026" }, "2026-12-25T15:00:00Z")).toContain("ESTAMOS FECHADOS");
  });
  it("dia comum ou conta sem fechamento: nada muda no prompt", () => {
    expect(aviso(casa, "2026-12-28T15:00:00Z")).toBe("");
    expect(aviso({}, "2026-12-25T15:00:00Z")).toBe("");
    expect(aviso(null, "2026-12-25T15:00:00Z")).toBe("");
    expect(aviso({ reserva_dias_fechados: [0, 1, 2, 3, 4, 5, 6] }, "2026-12-25T15:00:00Z")).not.toContain("próximo dia");
  });
});
