"use client";

import { useEffect } from "react";

/** Guarda no celular da pessoa o que ela já escreveu, para não perder se fechar a página antes de enviar. */
export function Rascunho({ chave, enviado }: { chave: string; enviado: boolean }) {
  useEffect(() => {
    const nome = `cadastro_${chave}`;
    const campos = Array.from(document.querySelectorAll<HTMLTextAreaElement>("textarea[name^=ficha_]"));
    try {
      if (enviado) {
        localStorage.removeItem(nome);
        // Sem isso, atualizar a página apagaria o que a pessoa escreveu depois de enviar.
        history.replaceState(null, "", location.pathname);
      }
      const salvo = JSON.parse(localStorage.getItem(nome) ?? "{}");
      for (const c of campos) if (typeof salvo[c.name] === "string") c.value = salvo[c.name];
    } catch {}
    const guardar = (e: Event) => {
      const c = e.target as HTMLTextAreaElement;
      if (!campos.includes(c)) return;
      try {
        localStorage.setItem(nome, JSON.stringify({ ...JSON.parse(localStorage.getItem(nome) ?? "{}"), [c.name]: c.value }));
      } catch {}
    };
    document.addEventListener("input", guardar);
    return () => document.removeEventListener("input", guardar);
  }, [chave, enviado]);
  return null;
}
