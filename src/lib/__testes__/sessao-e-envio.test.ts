import { afterEach, describe, expect, it, vi } from "vitest";
import { createServerClient } from "@supabase/ssr";
import { verificarSessaoAdmin } from "../sessaoAdmin";
import { dividirMensagemLonga } from "../dividirMensagem";
import { gerarRespostaComGemini } from "../gemini";
import { resumirArgumentos } from "../agente/ferramentas";
import { montarInstrucaoDeDiasFechados } from "../diasFechadosGemini";

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
const ADMIN = "98c2ea20-5c00-4ca4-8452-7639e44957f6";
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
const agora = () => Math.floor(Date.now() / 1000);

function cliente(cookies: { name: string; value: string }[]) {
  return createServerClient("https://exemplo.supabase.co", "anon", { cookies: { getAll: () => cookies, setAll() {} } });
}
function cookie(token: string) {
  const s = { access_token: token, refresh_token: "x", expires_at: agora() + 3600, expires_in: 3600, token_type: "bearer", user: { id: ADMIN } };
  return [{ name: "sb-exemplo-auth-token", value: "base64-" + b64(s) }];
}
const tokenHS = (sub: string) => `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub, email: "a@a.a", exp: agora() + 3600 })}.${b64("x")}`;

async function tokenES(sub: string, kid: string) {
  const par = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const base = `${b64({ alg: "ES256", typ: "JWT", kid })}.${b64({ sub, email: "a@a.a", exp: agora() + 3600 })}`;
  const assinatura = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, par.privateKey, Buffer.from(base));
  const jwk = { ...(await crypto.subtle.exportKey("jwk", par.publicKey)), kid, alg: "ES256", use: "sig" };
  return { token: `${base}.${Buffer.from(assinatura).toString("base64url")}`, jwk };
}
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json" } });

describe("sessão do painel", () => {
  it("sem cookie: sem sessão e sem chamada de rede", async () => {
    const f = vi.fn(); vi.stubGlobal("fetch", f);
    expect((await verificarSessaoAdmin(cliente([]))).tipo).toBe("sem_sessao");
    expect(f).not.toHaveBeenCalled();
  });
  it("HS256 forjado é recusado; o que o servidor confirma entra", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ msg: "invalid JWT", code: "bad_jwt" }, 403)));
    expect((await verificarSessaoAdmin(cliente(cookie(tokenHS(ADMIN))))).tipo).toBe("sem_sessao");
    vi.stubGlobal("fetch", vi.fn(async () => json({ id: ADMIN, email: "a@a.a" })));
    expect(await verificarSessaoAdmin(cliente(cookie(tokenHS(ADMIN))))).toEqual({ tipo: "admin", email: "a@a.a" });
  });
  it("ES256: assinatura certa entra, adulterada não", async () => {
    const { token, jwk } = await tokenES(ADMIN, "k1");
    vi.stubGlobal("fetch", vi.fn(async () => json({ keys: [jwk] })));
    expect((await verificarSessaoAdmin(cliente(cookie(token)))).tipo).toBe("admin");
    const [h, , s] = token.split(".");
    const falso = `${h}.${b64({ sub: ADMIN, exp: agora() + 9999 })}.${s}`;
    expect((await verificarSessaoAdmin(cliente(cookie(falso)))).tipo).toBe("sem_sessao");
  });
  it("usuário válido fora da lista não entra, a menos que liberado na variável", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json({ id: "outro" })));
    expect((await verificarSessaoAdmin(cliente(cookie(tokenHS("outro"))))).tipo).toBe("sem_acesso");
    vi.stubEnv("ADMIN_USER_IDS", "abc, outro");
    expect((await verificarSessaoAdmin(cliente(cookie(tokenHS("outro"))))).tipo).toBe("admin");
  });
  it("cookie ilegível ou rede fora nunca liberam nem quebram", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("rede"); }));
    expect((await verificarSessaoAdmin(cliente(cookie(tokenHS(ADMIN))))).tipo).toBe("sem_sessao");
    expect((await verificarSessaoAdmin(cliente(cookie("lixo")))).tipo).toBe("sem_sessao");
  });
});

describe("mensagens longas", () => {
  it("curta (ou vazia) volta idêntica", () => {
    for (const t of ["Oi!\n\nTudo bem? ", "", "a".repeat(950)]) expect(dividirMensagemLonga(t)).toEqual([t]);
  });
  it("divide sem perder conteúdo e respeitando o limite", () => {
    // A Meta conta bytes: "Pão…" tem 896 letras e 1.152 bytes, e era recusada.
    for (const t of ["Frase de teste número um. ".repeat(120), "x".repeat(3000), "🍣".repeat(1200), "a\n\n".repeat(900), "Pão é bom. 🍞 ".repeat(64)]) {
      const p = dividirMensagemLonga(t);
      expect(p.length).toBeGreaterThan(1);
      expect(p.every((x) => x.length > 0 && Buffer.byteLength(x) <= 950 && !/[\ud800-\udbff]$/.test(x))).toBe(true);
      expect(p.join("").replace(/\s/g, "")).toBe(t.replace(/\s/g, ""));
    }
  });
});

describe("Gemini", () => {
  const ok = () => json({ candidates: [{ content: { parts: [{ text: " oi " }] } }] });
  it("tenta de novo em falha passageira, não em erro definitivo", async () => {
    vi.stubEnv("GEMINI_API_KEY", "k");
    const f = vi.fn().mockResolvedValueOnce(json({}, 503)).mockResolvedValueOnce(ok());
    vi.stubGlobal("fetch", f);
    expect(await gerarRespostaComGemini("s", "m")).toBe("oi");
    expect(f).toHaveBeenCalledTimes(2);
    const g = vi.fn(async () => json({}, 400)); vi.stubGlobal("fetch", g);
    expect(await gerarRespostaComGemini("s", "m")).toBeNull();
    expect(g).toHaveBeenCalledTimes(1);
  });
});

describe("agente e calendário", () => {
  it("nunca registra senha", () => {
    const r = resumirArgumentos({ usuario: "ana", senha: "segredo123" });
    expect(r).toContain("ana"); expect(r).not.toContain("segredo123");
  });
  it("conta sem Reserva também respeita datas bloqueadas, sem falar de reserva", () => {
    const t = montarInstrucaoDeDiasFechados({ reserva_habilitada: false, reserva_modo: "periodo", reserva_datas_bloqueadas: "25/12/2026, 01/01/2027" }, new Date("2026-12-23T03:00:00Z"));
    expect(t).toContain("25/12/2026 (sexta-feira)"); expect(t).toContain("inclusive feriados"); expect(t).not.toContain("não aceitamos reserva");
  });
  it("sem Reserva, horário por dia (padrão nunca revisado) é ignorado", () => {
    expect(montarInstrucaoDeDiasFechados({ reserva_habilitada: false, reserva_modo: "horario", reserva_horarios: [{ dia: 1, ativo: true, inicio: "9:00", fim: "18:00" }] }, new Date())).toBe("");
  });
});
