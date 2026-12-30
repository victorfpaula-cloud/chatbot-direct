import { tirarFormatacao } from "@/lib/conversaNatural";

// Chamada à API do Gemini (Google) pra gerar a resposta quando nenhuma palavra-chave bate.
// O nome do modelo é configurável via variável de ambiente (GEMINI_MODEL) — se o nome padrão
// abaixo não existir mais na sua conta do Google AI Studio, dá pra trocar sem precisar mexer
// em código, só ajustando essa variável na Vercel.
const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-2.0-flash";

// Prazo TOTAL (as duas tentativas somadas), dentro dos 60s do webhook. A 1ª tentativa pode usar o
// prazo inteiro: resposta lenta (há casos de 20 a 28s) continua chegando. Só tenta de novo se a
// falha foi rápida e ainda sobra tempo útil.
const TENTATIVAS_DE_RESPOSTA = 2;
const PRAZO_TOTAL_DE_RESPOSTA_MS = 38_000;
const TEMPO_MINIMO_PRA_TENTAR_DE_NOVO_MS = 12_000;
const TEMPO_LIMITE_DE_CLASSIFICACAO_MS = 8_000;

const contarTokens = (n: unknown) => (typeof n === "number" ? n : 0);

export type TrocaAnterior = { mensagemDoCliente: string; respostaEnviada: string };

/**
 * `historico` é o que faltava pro Gemini não repetir sempre a mesma coisa (pedido do Victor,
 * 05/11/2026): sem ele, cada mensagem virava uma chamada isolada, sem nenhuma lembrança do que já
 * foi dito ANTES pra essa mesma pessoa — daí vinha a saudação/despedida de novo toda hora, mesmo
 * no meio de uma conversa em andamento. Trocas mais antigas primeiro, a mensagem atual sempre por
 * último (ver buscarHistoricoRecente em respostaAutomatica.ts, que já devolve nessa ordem).
 */
export async function gerarRespostaComGemini(
  promptDoSistema: string,
  mensagemDoCliente: string,
  historico: TrocaAnterior[] = [],
  // Avisa que a resposta não serve mais (a pessoa completou a mensagem): para sem tentar de novo.
  cancelar?: AbortSignal
): Promise<string | null> {
  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey) {
    console.error("GEMINI_API_KEY não está definida nas variáveis de ambiente.");
    return null;
  }

  const contents = [
    ...historico.flatMap((troca) => [
      { role: "user", parts: [{ text: troca.mensagemDoCliente }] },
      { role: "model", parts: [{ text: troca.respostaEnviada }] },
    ]),
    { role: "user", parts: [{ text: mensagemDoCliente }] },
  ];

  const corpo = JSON.stringify({
    system_instruction: { parts: [{ text: promptDoSistema }] },
    contents,
  });

  // Falha passageira (lentidão, limite de uso, erro 5xx, resposta vazia) ganha UMA nova tentativa;
  // antes o cliente ficava sem resposta. Erro definitivo (chave/pedido inválido) não repete.
  const prazo = Date.now() + PRAZO_TOTAL_DE_RESPOSTA_MS;
  for (let tentativa = 1; tentativa <= TENTATIVAS_DE_RESPOSTA; tentativa++) {
    const inicio = Date.now();
    const limite = AbortSignal.timeout(Math.max(1, prazo - inicio));
    try {
      const resposta = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${apiKey}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: corpo,
          cache: "no-store",
          signal: cancelar ? AbortSignal.any([limite, cancelar]) : limite,
        }
      );

      if (resposta.ok) {
        const dados = await resposta.json();
        const partes: any[] = dados?.candidates?.[0]?.content?.parts ?? [];
        const texto = partes.filter((p) => !p?.thought && typeof p?.text === "string").map((p) => p.text).join("").trim();
        const uso = dados?.usageMetadata;
        console.log(
          `Gemini ${dados?.modelVersion ?? GEMINI_MODEL}: ${Date.now() - inicio}ms, entrada ${contarTokens(uso?.promptTokenCount)}, ` +
            `pensamento ${contarTokens(uso?.thoughtsTokenCount)}, resposta ${contarTokens(uso?.candidatesTokenCount)}`
        );
        if (texto) return tirarFormatacao(texto);
        console.error(`Gemini respondeu vazio (tentativa ${tentativa}):`, dados?.candidates?.[0]?.finishReason);
      } else {
        const corpoErro = await resposta.text().catch(() => "");
        console.error(`Falha ao chamar o Gemini (status ${resposta.status}, tentativa ${tentativa}):`, corpoErro);
        if (resposta.status !== 429 && resposta.status < 500) return null;
      }
    } catch (erro) {
      if (cancelar?.aborted) return null;
      console.error(`Falha ao chamar o Gemini (tentativa ${tentativa}):`, erro instanceof Error ? erro.name : "erro");
    }
    if (prazo - Date.now() < TEMPO_MINIMO_PRA_TENTAR_DE_NOVO_MS) return null;
    if (tentativa < TENTATIVAS_DE_RESPOSTA) await new Promise((resolve) => setTimeout(resolve, 800));
  }

  return null;
}

/**
 * Classificação separada e barata (não é a resposta de verdade pro cliente, só uma checagem extra
 * que roda depois que ela já foi enviada) — usada só pra decidir se dispara o aviso por e-mail de
 * reclamação (ver enviarEmailDeReclamacao, em email.ts). Em qualquer falha (rede, chave não
 * configurada, resposta fora do esperado), assume que NÃO é reclamação: melhor deixar passar um
 * aviso do que arriscar travar o processamento de uma mensagem por causa de uma checagem extra.
 */
export async function detectarReclamacao(mensagemDoCliente: string): Promise<boolean> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return false;

  try {
    const resposta = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${apiKey}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          system_instruction: {
            parts: [
              {
                text:
                  'Você classifica mensagens que clientes mandam no Instagram Direct de um negócio. ' +
                  'Responda SOMENTE "SIM" se a mensagem for uma reclamação de verdade (insatisfação ' +
                  'com produto, atendimento, cobrança, demora, erro etc.) ou SOMENTE "NAO" pra ' +
                  "qualquer outra coisa (dúvida, elogio, pedido, conversa neutra). Nunca responda " +
                  "mais nada além dessa única palavra.",
              },
            ],
          },
          contents: [{ role: "user", parts: [{ text: mensagemDoCliente }] }],
        }),
        cache: "no-store",
        signal: AbortSignal.timeout(TEMPO_LIMITE_DE_CLASSIFICACAO_MS),
      }
    );

    if (!resposta.ok) return false;

    const dados = await resposta.json();
    const texto = dados?.candidates?.[0]?.content?.parts?.[0]?.text;
    return typeof texto === "string" && texto.trim().toUpperCase().startsWith("SIM");
  } catch (erro) {
    console.error("Falha ao classificar reclamação com o Gemini:", erro);
    return false;
  }
}

/** Tarefa interna (preparar pergunta, revisar resposta): devolve JSON, ou null em qualquer falha. */
export async function gerarJsonComGemini(instrucoes: string, entrada: unknown, prazoMs: number): Promise<unknown> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return null;
  try {
    const resposta = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${apiKey}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: instrucoes }] },
        contents: [{ role: "user", parts: [{ text: JSON.stringify(entrada) }] }],
        generationConfig: { responseMimeType: "application/json", temperature: 0.2 },
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(prazoMs),
    });
    if (!resposta.ok) {
      console.error(`Falha na tarefa interna do Gemini (status ${resposta.status}):`, (await resposta.text().catch(() => "")).slice(0, 500));
      return null;
    }
    const partes: any[] = (await resposta.json())?.candidates?.[0]?.content?.parts ?? [];
    return JSON.parse(partes.filter((p) => !p?.thought && typeof p?.text === "string").map((p) => p.text).join(""));
  } catch (erro) {
    console.error("Falha na tarefa interna do Gemini:", erro instanceof Error ? erro.name : "erro");
    return null;
  }
}
