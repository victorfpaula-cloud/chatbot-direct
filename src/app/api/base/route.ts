import { NextRequest, NextResponse } from "next/server";
import { criarClienteAdmin } from "@/lib/supabase/admin";
import { fichaDoFormulario } from "@/lib/baseDoBot";
import { aplicarCadastro, COLUNAS_DO_CADASTRO, criarCadastro, type Cadastro } from "@/lib/cadastros";
import { dispensarDuvida, ensinarResposta } from "@/lib/duvidasDoBot";
import { aprovarRespostas, descartarPergunta, garantirLink, prepararPerguntas, revisarRespostas } from "@/lib/duvidasDoDono";

export const maxDuration = 60;

/** Ações das telas Dúvidas e Novo cliente. Exige login do painel (middleware). */
export async function POST(request: NextRequest) {
  const f = await request.formData();
  const campo = (nome: string) => f.get(nome)?.toString().trim() ?? "";
  const ir = (caminho: string) => NextResponse.redirect(new URL(caminho, request.url), 303);
  const admin = criarClienteAdmin();
  const conta = campo("account_id");
  const cadastroId = campo("cadastro_id");
  const acao = campo("acao");
  let voltar = "/contas/novos";

  try {
    if (campo("descartar") || ["preparar_perguntas", "renovar_link", "revisar_respostas", "aprovar_respostas"].includes(acao)) {
      voltar = `/contas/${conta}/gemini/duvidas`;
      if (campo("descartar")) await descartarPergunta(admin, conta, campo("descartar"));
      else if (acao === "preparar_perguntas") return await prepararPerguntas(admin, conta).then(() => ir(`${voltar}?preparadas=1`));
      else if (acao === "renovar_link") await garantirLink(admin, conta);
      else if (acao === "revisar_respostas") await revisarRespostas(admin, conta);
      else {
        const marcadas = f.getAll("resposta_id").map(String).filter((id) => f.has(`usar_${id}`));
        await aprovarRespostas(admin, conta, marcadas.map((id) => ({ id, campo: campo(`campo_${id}`), texto: campo(`texto_${id}`), tirar: f.has(`tirar_${id}`) })));
        return ir(`${voltar}?ensinado=1`);
      }
      return ir(voltar);
    }

    if (acao === "ensinar" || acao === "dispensar") {
      voltar = `/contas/${conta}/gemini/duvidas`;
      if (acao === "ensinar") await ensinarResposta(admin, conta, campo("pergunta"), campo("resposta"));
      await dispensarDuvida(admin, conta, campo("ids").split(",").filter(Boolean));
      return ir(acao === "ensinar" ? `${voltar}?ensinado=1` : voltar);
    }

    if (acao === "criar_cadastro") {
      if (conta) voltar = `/contas/${conta}/gemini`;
      if (!campo("nome")) throw new Error("Escreva o nome do lugar.");
      const novo = await criarCadastro(admin, campo("nome"), conta || null);
      return ir(conta ? voltar : `/contas/novos/${novo.id}`);
    }

    voltar = `/contas/novos/${cadastroId}`;
    if (acao === "excluir_cadastro") {
      const { error } = await admin.from("chatbot_cadastros").delete().eq("id", cadastroId);
      if (error) throw new Error(error.message);
      return ir("/contas/novos");
    }
    if (acao === "salvar_cadastro" || acao === "aplicar_cadastro") {
      const { data, error } = await admin
        .from("chatbot_cadastros")
        .update({ ficha: fichaDoFormulario(f) })
        .eq("id", cadastroId)
        .select(COLUNAS_DO_CADASTRO)
        .single();
      if (error) throw new Error(error.message);
      if (acao === "salvar_cadastro") return ir(`${voltar}?salvo=1`);
      if (!campo("conta_destino")) throw new Error("Escolha a conta que vai receber as informações.");
      await aplicarCadastro(admin, data as Cadastro, campo("conta_destino"));
      return ir(`/contas/${campo("conta_destino")}/gemini?salvo=1`);
    }
    return ir("/contas");
  } catch (e) {
    console.error(`Falha em "${acao}" na base do bot:`, e);
    return ir(`${voltar}?erro=${encodeURIComponent(e instanceof Error ? e.message : "Não deu certo. Tente de novo.")}`);
  }
}
