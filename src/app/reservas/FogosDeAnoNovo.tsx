"use client";

import { useEffect, useRef } from "react";
import { ehEpocaDeAnoNovo } from "@/lib/anoNovo";

const DURACAO_MS = 6000; // tempo total dos fogos na tela
const FADE_MS = 900; // parte final, em que tudo vai sumindo
const CORES = ["255,209,102", "255,255,255", "255,111,156", "110,231,249", "167,139,250", "134,239,172"];

type Faisca = { x: number; y: number; vx: number; vy: number; vida: number; duracao: number; cor: string };
type Foguete = { sai: number; x: number; alvo: number; cor: string; estourou: boolean };

/**
 * Fogos de Ano Novo ao abrir a tela do funcionário (pedido do Victor, dezembro/2026): uns 6 segundos
 * e somem. Estouram TODA vez que a tela carrega, de 26/12 a 1º/01 (ver src/lib/anoNovo.ts). Não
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

      // Momento de saída e posição (fração da tela) de cada foguete.
      const roteiro = [
        [0, 0.28, 0.24], [350, 0.74, 0.18], [1000, 0.5, 0.34], [1700, 0.2, 0.42],
        [2200, 0.8, 0.36], [2900, 0.42, 0.16], [3500, 0.66, 0.28], [3650, 0.24, 0.22],
      ];
      const foguetes: Foguete[] = roteiro.map(([sai, x, alvo], i) => ({
        sai, x: x * largura, alvo: alvo * altura, cor: CORES[i % CORES.length], estourou: false,
      }));
      const SUBIDA_MS = 650;
      const alcance = Math.min(largura, 520) * 0.55;
      let faiscas: Faisca[] = [];
      let inicio: number | null = null;
      let anterior = 0;

      function risco(x: number, y: number, dx: number, dy: number, cor: string, alfa: number, grossura: number) {
        if (!ctx) return;
        ctx.strokeStyle = `rgba(${cor},${alfa.toFixed(3)})`;
        ctx.lineWidth = grossura;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x - dx, y - dy);
        ctx.stroke();
      }

      function quadro(t: number) {
        if (cancelado || !ctx) return;
        if (inicio === null) {
          inicio = t;
          anterior = t;
        }
        const dt = Math.min((t - anterior) / 1000, 0.05);
        anterior = t;
        const decorrido = t - inicio;
        const fade = decorrido > DURACAO_MS - FADE_MS ? Math.max(0, (DURACAO_MS - decorrido) / FADE_MS) : 1;

        ctx.clearRect(0, 0, largura, altura);
        for (const f of foguetes) {
          const p = (decorrido - f.sai) / SUBIDA_MS;
          if (f.estourou || p < 0) continue;
          if (p < 1) {
            const subida = 1 - (1 - p) * (1 - p);
            const y = altura - (altura - f.alvo) * subida;
            risco(f.x, y, 0, -(8 + 30 * (1 - p)), f.cor, 0.9 * fade, 2.2);
            continue;
          }
          f.estourou = true;
          const quantas = 84;
          for (let i = 0; i < quantas; i++) {
            const angulo = (i / quantas) * Math.PI * 2 + Math.random() * 0.12;
            const forca = alcance * (i % 3 === 0 ? 0.55 + Math.random() * 0.25 : 0.9 + Math.random() * 0.35);
            faiscas.push({
              x: f.x, y: f.alvo, vx: Math.cos(angulo) * forca, vy: Math.sin(angulo) * forca,
              vida: 0, duracao: 1.4 + Math.random() * 0.8, cor: i % 7 === 0 ? "255,255,255" : f.cor,
            });
          }
        }

        const freio = Math.pow(0.16, dt);
        faiscas = faiscas.filter((s) => s.vida < s.duracao);
        for (const s of faiscas) {
          s.vida += dt;
          s.vx *= freio;
          s.vy = s.vy * freio + 90 * dt;
          s.x += s.vx * dt;
          s.y += s.vy * dt;
          const resto = Math.max(0, 1 - s.vida / s.duracao);
          // Brilho: um traço largo e fraco por baixo do traço vivo.
          const alfa = Math.min(1, resto * 1.7) * fade;
          risco(s.x, s.y, s.vx * 0.11, s.vy * 0.11, s.cor, alfa * 0.25, 4 + resto * 4);
          risco(s.x, s.y, s.vx * 0.09, s.vy * 0.09, s.cor, alfa, 1.4 + resto * 1.8);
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
