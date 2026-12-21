import { describe, it, expect } from "vitest";
import { montarInstrucaoDeDiasFechados } from "../diasFechadosGemini";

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
    expect(montarInstrucaoDeDiasFechados({ reserva_habilitada: false, reserva_dias_fechados: [0] }, agora)).toBe("");
    expect(montarInstrucaoDeDiasFechados({ reserva_habilitada: true, reserva_modo: "periodo" }, agora)).toBe("");
    expect(montarInstrucaoDeDiasFechados(null, agora)).toBe("");
  });
});
