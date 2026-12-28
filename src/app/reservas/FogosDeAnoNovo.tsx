"use client";

import { useEffect, useRef } from "react";
import { ehEpocaDeAnoNovo } from "@/lib/anoNovo";

const DURACAO_MS = 3000; // tempo total dos fogos na tela
const FADE_MS = 600; // parte final, em que tudo vai sumindo
const SUBIDA_MS = 460;
/** Momento de saída, posição na tela (fração) e as duas cores de cada um: fora e miolo. */
const ROTEIRO = [
  { sai: 0, x: 0.3, y: 0.26, cor: "255,196,87", miolo: "255,241,205" },
  { sai: 380, x: 0.72, y: 0.18, cor: "255,105,160", miolo: "255,205,225" },
  { sai: 800, x: 0.42, y: 0.38, cor: "94,214,255", miolo: "214,245,255" },
  { sai: 1150, x: 0.64, y: 0.29, cor: "174,140,255", miolo: "255,226,150" },
];

type Faisca = {
  x: number; y: number; vx: number; vy: number; vida: number; duracao: number;
  cor: string; raio: number; fase: number;
};

/** Bolinha de luz com halo, desenhada uma vez por cor e carimbada em cada faísca. */
function criarBrilho(cor: string): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = c.height = 48;
  const g = c.getContext("2d");
  if (g) {
    const luz = g.createRadialGradient(24, 24, 0, 24, 24, 24);
    luz.addColorStop(0, "rgba(255,255,255,1)");
    luz.addColorStop(0.14, `rgba(${cor},1)`);
    luz.addColorStop(0.42, `rgba(${cor},0.22)`);
    luz.addColorStop(1, `rgba(${cor},0)`);
    g.fillStyle = luz;
    g.fillRect(0, 0, 48, 48);
  }
  return c;
}

/**
 * Fogos de Ano Novo ao abrir a tela do funcionário (pedido do Victor, dezembro/2026): uns 3 segundos
 * e somem. Estouram TODA vez que a tela carrega, de 26/12 a 3/01 (ver src/lib/anoNovo.ts). Não
 * capturam toque (pointer-events: none), respeitam "reduzir movimento" do aparelho e, quando o app
 * abre com a splash em vídeo, esperam ela terminar pra não estourar escondidos atrás dela.
 */
export function FogosDeAnoNovo() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!ehEpocaDeAnoNovo()) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;

    let animacao = 0;
    let esperaSplash: ReturnType<typeof setInterval> | undefined;
    let iniciar: ReturnType<typeof setTimeout> | undefined;
    let cancelado = false;

    function comecar() {
      const canvas = canvasRef.current;
      if (!canvas || cancelado) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const largura = window.innerWidth;
      const altura = window.innerHeight;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(largura * dpr);
      canvas.height = Math.round(altura * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.lineCap = "round";

      const brilhos = new Map<string, HTMLCanvasElement>();
      const brilho = (cor: string) => {
        let b = brilhos.get(cor);
        if (!b) brilhos.set(cor, (b = criarBrilho(cor)));
        return b;
      };
      const carimbar = (cor: string, x: number, y: number, raio: number, alfa: number) => {
        ctx.globalAlpha = Math.max(0, Math.min(1, alfa));
        ctx.drawImage(brilho(cor), x - raio, y - raio, raio * 2, raio * 2);
        ctx.globalAlpha = 1;
      };
      const rastro = (cor: string, x1: number, y1: number, x2: number, y2: number, grossura: number, alfa: number) => {
        ctx.strokeStyle = `rgba(${cor},${Math.max(0, alfa).toFixed(3)})`;
        ctx.lineWidth = grossura;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      };

      const alcance = Math.min(largura, 520) * 0.68;
      const foguetes = ROTEIRO.map((f) => ({ ...f, estourou: false, anteriorY: altura, clarao: 0 }));
      let faiscas: Faisca[] = [];
      let inicio: number | null = null;
      let anterior = 0;

      function estourar(x: number, y: number, cor: string, miolo: string) {
        // Anel de fora, na cor do fogo, e um miolo mais claro e curto: dá volume de esfera.
        for (const [quantas, forca, c, raio] of [[46, 1, cor, 5.5], [22, 0.52, miolo, 4]] as const) {
          for (let i = 0; i < quantas; i++) {
            const angulo = (i / quantas) * Math.PI * 2 + Math.random() * 0.1;
            const v = alcance * forca * (0.9 + Math.random() * 0.2);
            faiscas.push({
              x, y, vx: Math.cos(angulo) * v, vy: Math.sin(angulo) * v,
              vida: 0, duracao: 0.95 + Math.random() * 0.4, cor: c, raio, fase: Math.random() * Math.PI * 2,
            });
          }
        }
      }

      function quadro(t: number) {
        if (cancelado || !ctx || !canvas) return;
        if (inicio === null) {
          inicio = t;
          anterior = t;
        }
        const dt = Math.min((t - anterior) / 1000, 0.05);
        anterior = t;
        const decorrido = t - inicio;
        canvas.style.opacity = String(
          decorrido > DURACAO_MS - FADE_MS ? Math.max(0, (DURACAO_MS - decorrido) / FADE_MS) : 1
        );

        // Apaga aos poucos o quadro anterior (sem pintar o fundo): é o que deixa o rastro.
        ctx.globalCompositeOperation = "destination-out";
        ctx.fillStyle = `rgba(0,0,0,${(1 - Math.exp(-dt * 13)).toFixed(3)})`;
        ctx.fillRect(0, 0, largura, altura);
        ctx.globalCompositeOperation = "lighter";

        for (const f of foguetes) {
          const x = f.x * largura;
          const topo = f.y * altura;
          if (f.clarao > 0) {
            carimbar(f.cor, x, topo, 90 * (1.3 - f.clarao), f.clarao * 0.55);
            f.clarao -= dt * 4;
          }
          const p = (decorrido - f.sai) / SUBIDA_MS;
          if (f.estourou || p < 0) continue;
          if (p < 1) {
            const y = altura - (altura - topo) * (1 - (1 - p) * (1 - p));
            const inicioY = f.anteriorY === altura ? y + 24 : f.anteriorY;
            rastro(f.miolo, x, inicioY, x, y, 2, 0.75);
            carimbar(f.miolo, x, y, 7, 0.95);
            f.anteriorY = y;
            continue;
          }
          f.estourou = true;
          f.clarao = 1;
          estourar(x, topo, f.cor, f.miolo);
        }

        const freio = Math.pow(0.09, dt);
        faiscas = faiscas.filter((s) => s.vida < s.duracao);
        for (const s of faiscas) {
          const { x, y } = s;
          s.vida += dt;
          s.vx *= freio;
          s.vy = s.vy * freio + 70 * dt;
          s.x += s.vx * dt;
          s.y += s.vy * dt;
          const resto = Math.max(0, 1 - s.vida / s.duracao);
          // No fim as faíscas cintilam antes de sumir.
          const cintila = resto < 0.45 ? 0.35 + 0.65 * Math.abs(Math.sin(s.fase + s.vida * 26)) : 1;
          const alfa = Math.min(1, resto * 2) * cintila;
          rastro(s.cor, x, y, s.x, s.y, 0.6 + resto * 1.4, alfa * 0.8);
          carimbar(s.cor, s.x, s.y, s.raio * (0.5 + resto * 0.6), alfa);
        }

        if (decorrido < DURACAO_MS) {
          animacao = requestAnimationFrame(quadro);
        } else {
          ctx.clearRect(0, 0, largura, altura);
        }
      }

      animacao = requestAnimationFrame(quadro);
    }

    // Splash em vídeo no ar (app instalado): o layout deixa essa classe no <html> até ela sumir.
    // Espera ela terminar (no máximo ~4,5s, por segurança) e começa logo depois.
    const esperarFimDaSplash = () => {
      let tentativas = 0;
      esperaSplash = setInterval(() => {
        tentativas += 1;
        const splashNoAr = document.documentElement.classList.contains("cd-aguardando-splash-reservas");
        if (!splashNoAr || tentativas > 30) {
          clearInterval(esperaSplash);
          iniciar = setTimeout(comecar, 450);
        }
      }, 150);
    };

    if (document.documentElement.classList.contains("cd-aguardando-splash-reservas")) {
      esperarFimDaSplash();
    } else {
      iniciar = setTimeout(comecar, 400);
    }

    return () => {
      cancelado = true;
      cancelAnimationFrame(animacao);
      if (esperaSplash) clearInterval(esperaSplash);
      if (iniciar) clearTimeout(iniciar);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-[60] h-full w-full"
    />
  );
}
