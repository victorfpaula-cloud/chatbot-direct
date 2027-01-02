import { MINUTOS_POR_ATENDIMENTO } from "@/lib/analises";
import { resumirPainel, tempoMedio, type Painel } from "@/lib/franquia";
import type { PdfPronto } from "@/lib/pdf/gerar";

// Envio de e-mail via Resend (REST API pura, sem SDK) — mesmo padrão já usado nos projetos irmãos
// agendador-stories e ShoppingHub (ver src/lib/email.ts de lá). Usado só pra avisar o Victor
// quando o Gemini identifica uma reclamação numa conversa do Direct, pra ele conseguir tratar ou
// encaminhar pro responsável rápido.
//
// Nunca lança erro: se RESEND_API_KEY/ALERT_EMAIL não estiverem configuradas, ou o envio falhar
// por qualquer motivo, quem chama segue normalmente — um aviso que não chegou nunca pode travar
// nem confundir o processamento de uma mensagem real.
const RESEND_API_URL = "https://api.resend.com/emails";

// Domínio automesa.com.br verificado na Resend (SPF/DKIM configurados) — dá pra mandar de
// qualquer endereço @automesa.com.br, mesmo sem essa caixa existir de verdade (a Resend não
// confere se a caixa existe, só que o domínio é seu). Antes disso o remetente era o
// onboarding@resend.dev padrão da Resend, que só entregava pro e-mail dono da própria conta
// Resend — não dava pra mandar relatório pra e-mail arbitrário de cliente. Agora entrega
// normalmente pra qualquer destinatário.
const REMETENTE = "AutoMesa <relatorios@automesa.com.br>";

export async function enviarEmailDeReclamacao(dados: {
  contaNome: string;
  clienteNome: string;
  clienteUsername: string | null;
  mensagemDoCliente: string;
  respostaEnviada: string;
  horario: string;
}): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY;
  const destinatario = process.env.ALERT_EMAIL;

  if (!apiKey || !destinatario) return;

  const identificacaoDoCliente = dados.clienteUsername
    ? `${dados.clienteNome} (@${dados.clienteUsername})`
    : dados.clienteNome;

  const corpo = [
    "Nova reclamação detectada e registrada no chatbot-direct.",
    "",
    `Conta: ${dados.contaNome}`,
    `Cliente: ${identificacaoDoCliente}`,
    `Horário: ${dados.horario}`,
    "",
    `Reclamação: ${dados.mensagemDoCliente}`,
    "",
    `Resposta que o Gemini deu: ${dados.respostaEnviada}`,
    "",
    "Precisa de atenção — dá uma olhada e encaminha pro responsável se for o caso.",
  ].join("\n");

  try {
    await fetch(RESEND_API_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: REMETENTE,
        to: [destinatario],
        subject: `Nova reclamação — ${dados.contaNome}`,
        text: corpo,
      }),
      cache: "no-store",
    });
  } catch (erro) {
    console.error("Falha ao enviar e-mail de aviso de reclamação:", erro);
  }
}

/** Contato pelo formulário do final da home de vendas (/site) — sempre pro e-mail pessoal do
 * Victor (fixo, não é o mesmo ALERT_EMAIL das reclamações: é lead comercial, não operação).
 * Devolve o resultado (como enviarRelatorioPorEmail, ao contrário de enviarEmailDeReclamacao) porque
 * aqui um envio que falhou silenciosamente vira um lead perdido de verdade — a rota que chama isso
 * precisa poder avisar o visitante que não deu certo. */
export async function enviarEmailDeContatoDoSite(dados: {
  nome: string;
  whatsapp: string;
  restaurante: string;
  mensagem: string;
}): Promise<{ sucesso: boolean; erro?: string }> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return { sucesso: false, erro: "RESEND_API_KEY não configurada nesse ambiente." };

  const corpo = [
    "Novo contato pelo formulário do site (automesa.com.br).",
    "",
    `Nome: ${dados.nome}`,
    `Restaurante: ${dados.restaurante}`,
    `WhatsApp: ${dados.whatsapp}`,
    "",
    `Mensagem: ${dados.mensagem || "(sem mensagem)"}`,
  ].join("\n");

  try {
    const resposta = await fetch(RESEND_API_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: REMETENTE,
        to: ["victorfpaula@gmail.com"],
        subject: `Novo contato do site — ${dados.restaurante}`,
        text: corpo,
      }),
      cache: "no-store",
    });

    if (!resposta.ok) {
      const corpoDoErro = await resposta.text().catch(() => "");
      console.error(`Falha ao enviar e-mail de contato do site (${resposta.status}): ${corpoDoErro}`);
      return { sucesso: false, erro: `Resend recusou o envio (${resposta.status}).` };
    }

    return { sucesso: true };
  } catch (erro) {
    console.error("Falha ao enviar e-mail de contato do site:", erro);
    return { sucesso: false, erro: "Falha de rede ao tentar enviar." };
  }
}

function formatarPeriodoExtenso(inicioISO: string, fimISO: string): string {
  const formatarDia = (iso: string) => {
    const [ano, mes, dia] = iso.split("-").map((v) => parseInt(v, 10));
    return new Date(Date.UTC(ano, mes - 1, dia, 12));
  };
  const inicio = new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC", day: "2-digit", month: "long" }).format(
    formatarDia(inicioISO)
  );
  const fim = new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC", day: "2-digit", month: "long", year: "numeric" }).format(
    formatarDia(fimISO)
  );
  return `${inicio} a ${fim}`;
}

function formatarDuracaoEmail(segundos: number): string {
  if (segundos < 60) return `${segundos}s`;
  const minutos = Math.floor(segundos / 60);
  const resto = segundos % 60;
  return resto > 0 ? `${minutos}min ${resto}s` : `${minutos}min`;
}

// Nome/@usuário vêm da Graph API do Instagram (dado de fora) — escapa antes de colocar no HTML do
// e-mail pra um nome com "&"/"<"/">" nunca quebrar a tabela.
function escaparHtml(texto: string): string {
  return texto.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/**
 * Corpo escuro, igual ao painel e ao PDF. "light dark" nos dois metas de propósito: dizendo que o
 * e-mail já serve para os dois modos, o Apple Mail não reescreve as cores por conta própria (foi o
 * que aconteceu no teste real com o Único quando o fundo era escuro sem esse aviso).
 */
export function corpoDoRelatorio(nome: string, periodo: string, painel: Painel): string {
  const t = painel.total;
  const n = (v: number) => v.toLocaleString("pt-BR");
  const horas = painel.analise?.horasPoupadas ?? 0;
  const segundos = tempoMedio(t);
  const numeros = [
    { valor: n(t.pessoas), rotulo: t.pessoas === 1 ? "pessoa chamou" : "pessoas chamaram" },
    { valor: n(t.respondidas), rotulo: t.respondidas === 1 ? "mensagem respondida" : "mensagens respondidas" },
    painel.temReserva ? { valor: n(t.reservas), rotulo: t.reservas === 1 ? "reserva feita" : "reservas feitas" } : { valor: segundos === null ? "–" : formatarDuracaoEmail(segundos), rotulo: "para responder, em média" },
  ];
  const fonte = "font-family:Outfit,'Helvetica Neue',Helvetica,Arial,sans-serif;";
  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>Relatório — ${escaparHtml(nome)}</title>
</head>
<body style="margin:0; padding:0; background:#07070f;" bgcolor="#07070f">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#07070f" style="background:#07070f;"><tr><td align="center" style="padding:28px 16px 36px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px; ${fonte}">
    <tr><td style="padding:0 4px 20px;">
      <h1 style="margin:0; font-size:26px; line-height:1.2; font-weight:600; color:#ffffff;">${escaparHtml(nome)}</h1>
      <p style="margin:6px 0 0; font-size:15px; color:#a3a3b2;">${periodo}</p>
    </td></tr>
    <tr><td bgcolor="#1a1938" style="background:#1a1938; border:1px solid #34326a; border-radius:22px; padding:26px 24px;">
      <p style="margin:0; font-size:15px; color:#d4d4dc;">Mensagens recebidas</p>
      <p style="margin:2px 0 0; font-size:60px; line-height:1.1; font-weight:600; color:#ffffff;">${n(t.mensagens)}</p>
      ${t.mensagens > 0 ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:20px; border-top:1px solid #34326a; table-layout:fixed;"><tr>${numeros
        .map((x) => `<td valign="top" style="padding:16px 8px 0 0;"><p style="margin:0; font-size:25px; font-weight:600; color:#ffffff;">${x.valor}</p><p style="margin:3px 0 0; font-size:13px; line-height:1.35; color:#a3a3b2;">${x.rotulo}</p></td>`)
        .join("")}</tr></table>` : ""}
    </td></tr>
    <tr><td style="padding:22px 4px 0;"><p style="margin:0; font-size:17px; line-height:1.55; color:#ececf4;">${escaparHtml(resumirPainel(painel))}</p></td></tr>
    ${horas >= 3 ? `<tr><td style="padding:22px 0 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#11111c" style="background:#11111c; border:1px solid #25253a; border-radius:18px;"><tr>
      <td width="1" style="padding:18px 0 18px 22px; font-size:46px; line-height:1; font-weight:600; color:#a5b4fc; white-space:nowrap;">${n(horas)}</td>
      <td style="padding:18px 22px 18px 16px;"><p style="margin:0; font-size:17px; font-weight:600; color:#ffffff;">horas economizadas da equipe</p><p style="margin:3px 0 0; font-size:13px; color:#a3a3b2;">Contando ${MINUTOS_POR_ATENDIMENTO} minutos por atendimento. Cada mensagem respondida pelo bot conta como um.</p></td>
    </tr></table></td></tr>` : ""}
    <tr><td style="padding:26px 4px 0;"><p style="margin:0; font-size:16px; line-height:1.5; color:#ffffff;">O relatório completo está no PDF em anexo.</p>
      <p style="margin:22px 0 0; font-size:13px; color:#8a8a99;">Enviado pelo AutoMesa.</p></td></tr>
  </table>
</td></tr></table>
</body>
</html>`;
}

/**
 * Manda o relatório de uma conta: o PDF do painel em anexo e, no corpo, só os números principais.
 * Devolve o resultado (ao contrário de enviarEmailDeReclamacao), porque o botão "Enviar agora"
 * precisa mostrar na tela se funcionou.
 */
export async function enviarRelatorioPorEmail(
  destinatarios: string[],
  { pdf, painel, nome, arquivo }: PdfPronto
): Promise<{ sucesso: boolean; erro?: string }> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return { sucesso: false, erro: "RESEND_API_KEY não configurada nesse ambiente." };

  const periodo = formatarPeriodoExtenso(painel.de, painel.ate);
  const html = corpoDoRelatorio(nome, periodo, painel);

  try {
    const resposta = await fetch(RESEND_API_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: REMETENTE,
        to: destinatarios,
        // Sem caixa de e-mail de verdade atrás de relatorios@automesa.com.br — se o cliente
        // responder o relatório, cai aqui (mesmo e-mail que já recebe os avisos de reclamação),
        // não se perde no vazio. Omitido se ALERT_EMAIL não estiver configurada.
        reply_to: process.env.ALERT_EMAIL || undefined,
        subject: `Relatório — ${nome} (${periodo})`,
        html,
        attachments: [{ filename: arquivo, content: pdf.toString("base64") }],
      }),
      cache: "no-store",
    });

    if (!resposta.ok) {
      const corpoDoErro = await resposta.text().catch(() => "");
      console.error(`Falha ao enviar relatório semanal (${resposta.status}): ${corpoDoErro}`);
      return { sucesso: false, erro: `Resend recusou o envio (${resposta.status}).` };
    }

    return { sucesso: true };
  } catch (erro) {
    console.error("Falha ao enviar relatório semanal:", erro);
    return { sucesso: false, erro: "Falha de conexão com o Resend." };
  }
}
