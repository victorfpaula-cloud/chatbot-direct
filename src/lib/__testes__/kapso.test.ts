import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";

// Interruptor do Kapso (pedido do dono, dezembro/2026): desligado por padrão, sem erro nem envio.
// Os testes garantem que, desligado, NADA sai e nenhum registro é tocado, e que ligado volta ao normal.

vi.mock("@/lib/webPush", () => ({
  notificarNovaReserva: vi.fn(async () => undefined),
  notificarLotacaoParcial: vi.fn(async () => undefined),
  notificarLotacaoAtingida: vi.fn(async () => undefined),
}));

import { enviarWhatsAppTemplate, kapsoAtivo } from "@/lib/kapsoApi";
import { processarLembretesDeReserva } from "@/lib/lembreteDeReserva";
import { notificarLotacaoAtingida, notificarLotacaoParcial } from "@/lib/notificacoesAdmin";
import * as webPush from "@/lib/webPush";

const ENV_ORIGINAL = { ...process.env };

function adminQueQuebraSeForUsado() {
  return {
    from: () => {
      throw new Error("o banco não devia ser consultado com o Kapso desligado");
    },
  } as never;
}

/** Banco falso que devolve um WhatsApp de admin cadastrado — para provar que ele é ignorado quando desligado. */
function adminComWhatsappCadastrado() {
  const consulta = {
    select: () => consulta,
    eq: () => consulta,
    maybeSingle: async () => ({ data: { reserva_admin_whatsapp: "17999990000", page_name: "Restaurante" } }),
  };
  return { from: () => consulta } as never;
}

describe("Kapso desligado (padrão)", () => {
  let fetchSpy: MockInstance<typeof fetch>;

  beforeEach(() => {
    process.env = { ...ENV_ORIGINAL };
    delete process.env.KAPSO_ATIVO;
    process.env.KAPSO_API_KEY = "chave-falsa";
    process.env.KAPSO_PHONE_NUMBER_ID = "123";
    fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 200 }));
  });
  afterEach(() => {
    fetchSpy.mockRestore();
    process.env = { ...ENV_ORIGINAL };
  });

  it("kapsoAtivo é falso sem a variável e com valores que não são 'ligado'", () => {
    expect(kapsoAtivo()).toBe(false);
    for (const valor of ["0", "false", "nao", "", "  ", "ativo?"]) {
      process.env.KAPSO_ATIVO = valor;
      expect(kapsoAtivo()).toBe(false);
    }
  });

  it("kapsoAtivo aceita 1, true e sim, ignorando espaços e maiúsculas (evita erro de digitação na Vercel)", () => {
    for (const valor of ["1", " 1 ", "true", "TRUE", "Sim"]) {
      process.env.KAPSO_ATIVO = valor;
      expect(kapsoAtivo()).toBe(true);
    }
  });

  it("enviarWhatsAppTemplate devolve false, não chama a rede e não registra erro", async () => {
    const erro = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const ok = await enviarWhatsAppTemplate("17999990000", "lembrete_reserva", "pt_BR", ["a"]);
    expect(ok).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(erro).not.toHaveBeenCalled();
    erro.mockRestore();
  });

  it("o cron de lembretes não consulta o banco e devolve lista vazia (sem marcar nada como enviado)", async () => {
    const resultado = await processarLembretesDeReserva(adminQueQuebraSeForUsado());
    expect(resultado).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("alertas de lotação ao admin não enviam WhatsApp, mas o push continua sendo chamado", async () => {
    await notificarLotacaoParcial(adminComWhatsappCadastrado(), "conta", "jantar", 30, 60);
    await notificarLotacaoAtingida(adminComWhatsappCadastrado(), "conta", "jantar");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(webPush.notificarLotacaoParcial).toHaveBeenCalledTimes(1);
    expect(webPush.notificarLotacaoAtingida).toHaveBeenCalledTimes(1);
  });
});

describe("Kapso ligado (KAPSO_ATIVO=1) volta ao comportamento de antes", () => {
  let fetchSpy: MockInstance<typeof fetch>;

  beforeEach(() => {
    process.env = { ...ENV_ORIGINAL, KAPSO_ATIVO: "1", KAPSO_API_KEY: "chave-falsa", KAPSO_PHONE_NUMBER_ID: "123" };
    fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 200 }));
  });
  afterEach(() => {
    fetchSpy.mockRestore();
    process.env = { ...ENV_ORIGINAL };
  });

  it("kapsoAtivo é verdadeiro e o envio chama a API do Kapso", async () => {
    expect(kapsoAtivo()).toBe(true);
    const ok = await enviarWhatsAppTemplate("17999990000", "lembrete_reserva", "pt_BR", ["a"]);
    expect(ok).toBe(true);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(String(fetchSpy.mock.calls[0][0])).toContain("api.kapso.ai");
  });

  it("alerta de lotação máxima envia um WhatsApp ao número cadastrado", async () => {
    await notificarLotacaoAtingida(adminComWhatsappCadastrado(), "conta", "jantar");
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});

describe("rota do cron de lembretes com o Kapso desligado", () => {
  beforeEach(() => {
    process.env = { ...ENV_ORIGINAL, CRON_SECRET: "segredo-de-teste" };
    delete process.env.KAPSO_ATIVO;
  });
  afterEach(() => {
    process.env = { ...ENV_ORIGINAL };
    vi.resetModules();
  });

  it("sem o segredo recusa (401) e com o segredo responde 200 informando que o Kapso está desligado", async () => {
    vi.doMock("@/lib/supabase/admin", () => ({ criarClienteAdmin: adminQueQuebraSeForUsado }));
    const { GET } = await import("@/app/api/cron/lembrete-reservas/route");
    const { NextRequest } = await import("next/server");

    const semSegredo = await GET(new NextRequest("https://exemplo.com/api/cron/lembrete-reservas"));
    expect(semSegredo.status).toBe(401);

    const comSegredo = await GET(
      new NextRequest("https://exemplo.com/api/cron/lembrete-reservas", {
        headers: { authorization: "Bearer segredo-de-teste" },
      })
    );
    expect(comSegredo.status).toBe(200);
    expect(await comSegredo.json()).toEqual({ ok: true, kapso: "desligado", contas: [] });
  });
});
