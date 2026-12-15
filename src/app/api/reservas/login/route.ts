import { NextRequest, NextResponse } from "next/server";
import { criarClienteAdmin } from "@/lib/supabase/admin";
import {
  NOME_DO_COOKIE_DE_SESSAO,
  calcularExpiracaoDaSessao,
  gerarTokenDeSessao,
  registrarTentativaDeLogin,
  senhaConfere,
} from "@/lib/funcionarios";

export async function POST(request: NextRequest) {
  const formData = await request.formData();
  const usuario = formData.get("usuario")?.toString().trim() ?? "";
  const senha = formData.get("senha")?.toString() ?? "";

  if (!usuario || !senha) {
    return NextResponse.redirect(
      new URL("/reservas/login?erro=Preenche usuário e senha.", request.url)
    );
  }

  const admin = criarClienteAdmin();

  const { data: funcionario, error } = await admin
    .from("chatbot_funcionarios")
    .select("id, senha_hash, chatbot_accounts(active)")
    // Sem diferenciar maiúscula de minúscula: o teclado do celular costuma pôr a primeira letra em
    // maiúscula ("victor" virava "Victor") e o login falhava como "usuário ou senha incorretos".
    // ilike sem curingas (% e _ escapados) = igualdade ignorando caixa.
    .ilike("usuario", usuario.replace(/[\\%_]/g, (c) => `\\${c}`))
    .maybeSingle();

  // Mesma mensagem genérica pra usuário inexistente ou senha errada — não dá pra alguém tentando
  // adivinhar descobrir se um nome de usuário existe ou não só pela resposta. Usuário inexistente
  // não tem `funcionario.id` pra registrar a tentativa contra (nem conta pra atribuir), então só
  // segue sem logar nada nesse caso — mesmo comportamento anti-enumeração de sempre.
  if (error || !funcionario) {
    return NextResponse.redirect(
      new URL("/reservas/login?erro=Usuário ou senha incorretos.", request.url)
    );
  }

  if (!senhaConfere(senha, funcionario.senha_hash)) {
    await registrarTentativaDeLogin(admin, funcionario.id, "senha_incorreta");
    return NextResponse.redirect(
      new URL("/reservas/login?erro=Usuário ou senha incorretos.", request.url)
    );
  }

  // Conta pausada (botão "Pausar" em /contas) — recusa o login, sem criar sessão nenhuma, com uma
  // mensagem específica em vez do erro genérico acima (mesma checagem que o middleware faz pra
  // sessão já existente, ver validarSessaoDeFuncionario em src/lib/funcionarios-cookie.ts). Fica
  // registrado mesmo assim — é exatamente o caso que o relatório em /contas/[id]/funcionarios
  // existe pra mostrar: "fulano bateu na porta" enquanto a conta tava bloqueada.
  if (!(funcionario as any).chatbot_accounts?.active) {
    await registrarTentativaDeLogin(admin, funcionario.id, "conta_pausada");
    return NextResponse.redirect(new URL("/reservas/login?indisponivel=1", request.url));
  }

  const token = gerarTokenDeSessao();

  const { error: erroAoCriarSessao } = await admin.from("chatbot_funcionario_sessoes").insert({
    funcionario_id: funcionario.id,
    token,
    expira_em: calcularExpiracaoDaSessao(),
  });

  if (erroAoCriarSessao) {
    console.error("Falha ao criar sessão de funcionário:", erroAoCriarSessao);
    return NextResponse.redirect(
      new URL("/reservas/login?erro=Deu um erro pra entrar. Tenta de novo.", request.url)
    );
  }

  await registrarTentativaDeLogin(admin, funcionario.id, "sucesso");

  const resposta = NextResponse.redirect(new URL("/reservas", request.url));
  resposta.cookies.set(NOME_DO_COOKIE_DE_SESSAO, token, {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });

  return resposta;
}
