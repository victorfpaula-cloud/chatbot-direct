"use client";

import { useState } from "react";

/** Foto da unidade; sem foto (ou se o link da Meta venceu), a inicial do nome. */
export function Foto({ url, nome, className }: { url: string | null; nome: string; className: string }) {
  const [falhou, setFalhou] = useState(false);
  return url && !falhou ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={url} alt="" onError={() => setFalhou(true)} className={`shrink-0 rounded-full object-cover ${className}`} />
  ) : (
    <span aria-hidden="true" className={`flex shrink-0 items-center justify-center rounded-full bg-indigo-900 font-semibold text-indigo-100 ${className}`}>{nome.charAt(0).toUpperCase()}</span>
  );
}
