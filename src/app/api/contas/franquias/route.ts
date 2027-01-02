import { NextRequest, NextResponse } from "next/server";
import { criarClienteAdmin } from "@/lib/supabase/admin";
import { gerarHashDeSenha } from "@/lib/funcionarios";
import { salvarUnidades } from "@/lib/franquiaEdicao";

/** Só o administrador chega aqui (ver src/middleware.ts). */
export async function POST(request: NextRequest) {
  const form = await request.formData();
  const texto = (campo: string, max = 80) => form.get(campo)?.toString().trim().slice(0, max) ?? "";
  const ir = (caminho: string) => NextResponse.redirect(new URL(caminho, request.url), 303);
  const admin = criarClienteAdmin();
  const acao = texto("acao");
  const id = texto("franquia_id");
  const tela = id ? `/contas/franquias/${id}/editar` : "/contas/franquias";
  const falhou = (mensagem: string) => ir(`${tela}?erro=${encodeURIComponent(mensagem)}`);

  try {
    if (acao === "criar") {
      const nome = texto("nome");
      if (!nome) return falhou("Escreva o nome da franquia.");
      const { data, error } = await admin.from("chatbot_franquias").insert({ nome }).select("id").single();
      if (error) throw new Error(error.message);
      return ir(`/contas/franquias/${data.id}/editar`);
    }
    if (!id) return falhou("Franquia não encontrada.");

    if (acao === "salvar") {
      const nome = texto("nome");
      if (!nome) return falhou("Escreva o nome da franquia.");
      const { error } = await admin.from("chatbot_franquias").update({ nome }).eq("id", id);
      if (error) throw new Error(error.message);
      await salvarUnidades(admin, id, form.getAll("unidade").map(String).map((conta) => ({ conta, apelido: texto(`apelido_${conta}`, 40) })));
      return ir(`${tela}?salvo=1`);
    }
    if (acao === "criar_acesso") {
      const usuario = texto("usuario", 60);
      const senha = form.get("senha")?.toString() ?? "";
      if (!usuario || senha.length < 8) return falhou("Preencha o usuário e uma senha com pelo menos 8 caracteres.");
      const { error } = await admin.from("chatbot_franquia_acessos").insert({ franquia_id: id, usuario, senha_hash: gerarHashDeSenha(senha) });
      if (error?.code === "23505") return falhou("Já existe alguém com esse usuário. Escolha outro.");
      if (error) throw new Error(error.message);
      return ir(`${tela}?acesso=1`);
    }
    if (acao === "remover_acesso") {
      const { error } = await admin.from("chatbot_franquia_acessos").delete().eq("id", texto("acesso_id")).eq("franquia_id", id);
      if (error) throw new Error(error.message);
      return ir(`${tela}?removido=1`);
    }
    if (acao === "desfazer") {
      const { error } = await admin.from("chatbot_franquias").delete().eq("id", id);
      if (error) throw new Error(error.message);
      return ir("/contas/franquias?desfeita=1");
    }
    return falhou("Ação desconhecida.");
  } catch (erro) {
    console.error("Falha em franquias:", acao, erro);
    return falhou("Não deu para salvar agora. Tente de novo.");
  }
}
