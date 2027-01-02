import { renderToBuffer } from "@react-pdf/renderer";
import sharp from "sharp";
import { contaComoFranquia, montarPainel, type Franquia, type Painel, type Periodo } from "@/lib/franquia";
import { hojeEmSaoPauloISO, somarDiasISO } from "@/lib/datas";
import { montarRelatorio } from "@/lib/relatorioSemanal";
import type { criarClienteAdmin } from "@/lib/supabase/admin";
import { RelatorioPdf, type MesDoRelatorio } from "./RelatorioPdf";

type Admin = ReturnType<typeof criarClienteAdmin>;
export type PdfPronto = { pdf: Buffer; painel: Painel; nome: string; arquivo: string };

/** Foto do Instagram em JPEG pequeno; se o link venceu, o PDF usa a inicial do nome. */
async function baixarFotos(franquia: Franquia, unidadeId?: string): Promise<Record<string, string>> {
  const quais = unidadeId ? franquia.unidades.filter((u) => u.id === unidadeId) : franquia.unidades.slice(0, 3);
  const pares = await Promise.all(quais.map(async (u) => {
    if (!u.foto) return null;
    try {
      const r = await fetch(u.foto, { signal: AbortSignal.timeout(4000), cache: "no-store" });
      if (!r.ok) return null;
      const jpeg = await sharp(Buffer.from(await r.arrayBuffer())).resize(120, 120, { fit: "cover" }).jpeg({ quality: 85 }).toBuffer();
      return [u.id, `data:image/jpeg;base64,${jpeg.toString("base64")}`] as const;
    } catch {
      return null;
    }
  }));
  return Object.fromEntries(pares.filter((p) => p !== null));
}

const nomeDoArquivo = (nome: string, p: Painel) =>
  `Relatorio ${nome.normalize("NFD").replace(/[^A-Za-z0-9 ]/g, "").replace(/ +/g, " ").trim().slice(0, 60)} ${p.de} a ${p.ate}.pdf`.replace(/ +/g, "-");

/** Franquia: só números, sem nome nem conversa de cliente, igual ao painel do franqueador. */
export async function gerarPdfDaFranquia(admin: Admin, franquia: Franquia, periodo: Periodo, unidadeId?: string): Promise<PdfPronto> {
  const [painel, fotos] = await Promise.all([montarPainel(admin, franquia, periodo, unidadeId), baixarFotos(franquia, unidadeId)]);
  const nome = franquia.unidades.find((u) => u.id === unidadeId)?.nome ?? franquia.nome;
  return { pdf: await renderToBuffer(<RelatorioPdf franquia={franquia} painel={painel} unidadeId={unidadeId} fotos={fotos} />), painel, nome, arquivo: nomeDoArquivo(nome, painel) };
}

/** Uma conta: o painel inteiro, mais mês a mês, Stories e quem chamou. `ate` é o último dia que entra. */
export async function gerarPdfDaConta(admin: Admin, contaId: string, periodo: Periodo, ate = hojeEmSaoPauloISO()): Promise<PdfPronto | null> {
  const franquia = await contaComoFranquia(admin, contaId);
  if (!franquia) return null;
  // A lista de conversas só existe por 30 dias.
  const dias = periodo === "hoje" ? 1 : periodo === "7" ? 7 : 30;
  const [painel, fotos, relatorio, { data: meses }] = await Promise.all([
    montarPainel(admin, franquia, periodo, undefined, ate),
    baixarFotos(franquia),
    montarRelatorio(admin, contaId, { inicioISO: somarDiasISO(ate, 1 - dias), fimISO: ate }),
    admin.from("chatbot_resumo_mensal").select("mes, pessoas, mensagens, reservas, reservas_pessoas").eq("account_id", contaId).order("mes", { ascending: false }),
  ]);
  const pdf = await renderToBuffer(
    <RelatorioPdf franquia={franquia} painel={painel} fotos={fotos} atendimentos={relatorio.atendimentos} meses={(meses ?? []) as MesDoRelatorio[]} stories={relatorio.storiesPorDia} />,
  );
  return { pdf, painel, nome: franquia.nome, arquivo: nomeDoArquivo(franquia.nome, painel) };
}

export const respostaComPdf = ({ pdf, arquivo }: PdfPronto) =>
  new Response(new Uint8Array(pdf), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${arquivo}"`, "Cache-Control": "no-store" } });
