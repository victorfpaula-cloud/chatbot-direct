"use client";

import { useEffect, useRef } from "react";
import { dataDeHojeEmSaoPaulo, ehEpocaDeNatal } from "@/lib/natal";

const CHAVE_DO_DIA = "neve-natal-dia";
const DURACAO_MS = 5200; // tempo total da neve na tela
const FADE_MS = 1100; // parte final, em que os flocos vão sumindo

/**
 * Neve de Natal ao abrir a tela do funcionário (pedido do Victor, dezembro/2026): uns 5 segundos de
 * flocos pequenos caindo, UMA vez por dia por aparelho, e some. Só de 1º a 24 de dezembro (ver
 * src/lib/natal.ts). Não captura toque (pointer-events: none), respeita "reduzir movimento" do
 * aparelho e, quando o app abre com a splash em vídeo, espera ela terminar pra neve não cair
 * escondida atrás dela.
 */
export function NeveDeNatal() {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!ehEpocaDeNatal()) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;

    const hoje = dataDeHojeEmSaoPaulo();
    try {
      if (window.localStorage.getItem(CHAVE_DO_DIA) === hoje) return;
    } catch {
      // Sem localStorage (aba anônima/bloqueado): segue e mostra — melhor que nunca mostrar.
    }

    let animacao = 0;
    let esperaSplash: ReturnType<typeof setInterval> | undefined;
    let iniciar: ReturnType<typeof setTimeout> | undefined;
    let cancelado = false;

    function comecar() {
      const canvas = canvasRef.current;
      if (!canvas || cancelado) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      try {
        window.localStorage.setItem(CHAVE_DO_DIA, hoje);
      } catch {
        // idem acima
      }

      const largura = window.innerWidth;
      const altura = window.innerHeight;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(largura * dpr);
      canvas.height = Math.round(altura * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const quantidade = Math.max(60, Math.min(110, Math.round(largura / 5)));
      const flocos = Array.from({ length: quantidade }, () => ({
        x: Math.random() * largura,
        y: -Math.random() * altura * 0.9 - 8,
        raio: 1.2 + Math.random() * 2.3,
        vel: 55 + Math.random() * 70,
        balanco: 8 + Math.random() * 16,
        fase: Math.random() * Math.PI * 2,
        freq: 0.6 + Math.random() * 1.1,
        alfa: 0.55 + Math.random() * 0.4,
      }));

      let inicio: number | null = null;
      let anterior = 0;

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
        for (const f of flocos) {
          f.y += f.vel * dt;
          if (f.y < -6 || f.y > altura + 6) continue;
          const x = f.x + Math.sin(f.fase + (decorrido / 1000) * f.freq) * f.balanco;
          ctx.beginPath();
          ctx.arc(x, f.y, f.raio, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(255,255,255,${(f.alfa * fade).toFixed(3)})`;
          ctx.fill();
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
