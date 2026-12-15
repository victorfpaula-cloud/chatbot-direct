import type { Metadata } from "next";
import type { ReactNode } from "react";

// Atalho próprio pra tela "Reservas — todas as contas" (ADM Master): ao adicionar essa página à
// tela de início do celular, abre direto nela (start_url) com ícone de calendário, sem mexer no
// manifest do resto do painel.
export const metadata: Metadata = {
  title: "Reservas — Admin",
  manifest: "/admin-reservas-manifest.webmanifest",
  appleWebApp: { capable: true, title: "Reservas Admin", statusBarStyle: "black-translucent" },
};

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
