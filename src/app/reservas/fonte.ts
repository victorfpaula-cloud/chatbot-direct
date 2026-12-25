import { Outfit } from "next/font/google";

// Só a área de reservas (o "painel de funcionário") usa essa fonte; o painel administrativo (/contas)
// continua com a de sempre. Arquivo próprio porque as janelas que abrem direto no <body> (portal)
// ficam fora do layout e precisam pedir a fonte de novo.
export const outfit = Outfit({ subsets: ["latin"], weight: ["400", "500", "600", "700", "800"], display: "swap" });
