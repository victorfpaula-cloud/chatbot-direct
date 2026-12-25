import { AsyncLocalStorage } from "node:async_hooks";

// O que o bot REALMENTE mandou enquanto tratava uma mensagem, pra aparecer em Atendimentos. A
// reserva manda várias mensagens de lugares diferentes; antes o histórico só dizia "Tratado pelo
// fluxo de reserva" e não dava pra saber o que o cliente leu.
const anotacoes = new AsyncLocalStorage<string[]>();

/** Roda `tarefa` e põe em `respostas`, na ordem, cada mensagem que saiu pro cliente. */
export function anotandoRespostas<T>(respostas: string[], tarefa: () => Promise<T>): Promise<T> {
  return anotacoes.run(respostas, tarefa);
}

/** Chamada por quem envia, só depois que a Meta aceitou a mensagem. */
export function anotarResposta(texto: string, botoes: string[] = []): void {
  anotacoes.getStore()?.push(botoes.length > 0 ? `${texto}\n${botoes.map((b) => `[${b}]`).join(" ")}` : texto);
}
