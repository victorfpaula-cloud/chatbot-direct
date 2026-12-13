import { Inter, Outfit } from "next/font/google";
import styles from "./pagina.module.css";
import { FormularioContato } from "./FormularioContato";

// Home de vendas do produto (automesa.com.br — ver a reescrita "/" -> "/site" em src/middleware.ts
// pro domínio próprio). Sem nenhuma leitura de banco: é conteúdo institucional, igual pra todo
// visitante, então fica estático de propósito (mais rápido, sem custo de servidor por acesso).
// Versão nova (dezembro/2026): Instagram reserva sozinho, link externo, mesmo cérebro, app da equipe.
export const metadata = {
  title: "AutoMesa — seu Instagram reserva sozinho",
  description:
    "O cliente manda mensagem no Instagram e o AutoMesa confirma a reserva sozinho. Também funciona por um link externo que vai por WhatsApp, com o mesmo cérebro: overbooking, horário e dias num lugar só, e um aplicativo para a equipe.",
};

const outfit = Outfit({
  subsets: ["latin"],
  weight: ["500", "600", "700", "800"],
  variable: "--fonte-display",
  display: "swap",
});
const inter = Inter({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--fonte-texto",
  display: "swap",
});

const EMAIL_DE_CONTATO = "contato@automesa.com.br";

export default function PaginaSite() {
  return (
    <div className={`${styles.pagina} ${outfit.variable} ${inter.variable}`}>
      <div className={styles.atmosfera} aria-hidden="true"><i className={styles.a}></i><i className={styles.b}></i><i className={styles.c}></i></div>

      <header className={styles.topo}>
        <div className={styles.miolo}>
          <a className={styles.marca} href="#topo" aria-label="AutoMesa">
            <svg viewBox="0 0 32 32" fill="none" aria-hidden="true"><rect width="32" height="32" rx="9" fill="#6366f1"/><path d="M8 20h16M10 20v-4a6 6 0 0 1 12 0v4" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"/><circle cx="16" cy="9.6" r="1.4" fill="#fff"/></svg>
            AutoMesa
          </a>
          <div className={styles.topoAcoes}>
            <a className={styles.entrar} href="/login">Entrar</a>
            <a className={`${styles.botao} ${styles.leve}`} href="#contato">Quero o AutoMesa</a>
          </div>
        </div>
      </header>

      <main id="topo">
        {/* HERO */}
        <section className={styles.hero}>
          <div className={styles.miolo}>
            <div>
              <p className={styles.rotulo}>Reservas pelo Instagram</p>
              <h1 style={{ marginTop: "14px" }}>Seu Instagram <em>reserva sozinho.</em> Sua equipe só recebe o cliente.</h1>
              <p className={styles.sub}>O cliente manda mensagem no Instagram. O AutoMesa entende, confirma a reserva e já deixa tudo organizado. Sem ninguém ficar preso no Direct respondendo mensagem no meio do serviço.</p>
              <div className={styles.acoes}>
                <a className={styles.botao} href="#contato">Quero o AutoMesa <span aria-hidden="true">→</span></a>
                <a href="#como-funciona" style={{ color: "var(--ink-2)", fontSize: "15px" }}>Ver como funciona</a>
              </div>
            </div>

            <div className={styles.celular} role="img" aria-label="Exemplo de conversa no Direct do Instagram em que o cliente pede uma mesa e a reserva é confirmada automaticamente.">
              <div className={styles.tela}>
                <div className={styles.dmTopo}>
                  <div className={styles.avatarDm} aria-hidden="true">R</div>
                  <div><b>Seu Restaurante</b><span>Instagram · Direct</span></div>
                </div>
                <div className={styles.dm}>
                  <div className={styles.horaDm}>Sábado, 18:42</div>
                  <div className={`${styles.bolha} ${styles.cliente}`}>Oi! Dá pra reservar uma mesa pra hoje à noite?</div>
                  <div className={`${styles.bolha} ${styles.bot}`}>Claro! Pra quando seria?</div>
                  <div className={styles.botoes}><span className={styles.tocado}>Hoje</span><span>Amanhã</span><span>Outro dia</span></div>
                  <div className={`${styles.bolha} ${styles.bot}`}>Almoço ou jantar?</div>
                  <div className={styles.botoes}><span>Almoço</span><span className={styles.tocado}>Jantar</span></div>
                  <div className={`${styles.bolha} ${styles.cliente}`}>4 pessoas</div>
                  <div className={styles.confirmado}>
                    <b><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>Reserva confirmada</b>
                    <p>Hoje, jantar · 4 pessoas</p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* DOR */}
        <section className={`${styles.secao} ${styles.dor}`}>
          <div className={styles.miolo}>
            <div>
              <p className={styles.rotulo}>O problema</p>
              <p className={styles.grande}>Sábado à noite, salão cheio, <em>Direct explodindo</em> e ninguém consegue responder a tempo.</p>
              <p className={styles.texto}>Reserva se perde, é anotada de qualquer jeito, vira mesa duplicada e mesa vazia. <strong>Não é falta de cliente, é falta de um sistema cuidando disso.</strong></p>
            </div>
            <div className={styles.direct} role="img" aria-label="Exemplo de várias mensagens de clientes no Direct sem resposta.">
              <div className={styles.dmCard}><div className={styles.ini}>M</div><div className={styles.msg}><span>Tem mesa pra hoje?</span><small>há 14 min</small></div><i className={styles.ponto}></i></div>
              <div className={styles.dmCard}><div className={styles.ini}>R</div><div className={styles.msg}><span>Reserva pra 8 pessoas, sábado</span><small>há 22 min</small></div><i className={styles.ponto}></i></div>
              <div className={styles.dmCard}><div className={styles.ini}>J</div><div className={styles.msg}><span>Alguém vai responder?</span><small>há 31 min</small></div><i className={styles.ponto}></i></div>
              <div className={styles.dmCard}><div className={styles.ini}>A</div><div className={styles.msg}><span>Consegue pras 21h?</span><small>há 40 min</small></div><i className={styles.ponto}></i></div>
              <div className={styles.perdas}><span>Reserva perdida</span><span>Anotada de qualquer jeito</span><span>Mesa duplicada</span><span>Mesa vazia</span></div>
            </div>
          </div>
        </section>

        {/* COMO FUNCIONA */}
        <section className={styles.secao} id="como-funciona">
          <div className={styles.miolo}>
            <div className={styles.cab}>
              <p className={styles.rotulo}>Como funciona</p>
              <h2>Do Direct à reserva, sem ninguém no meio.</h2>
            </div>
            <div className={styles.passos}>
              <article className={styles.passo}>
                <div className={styles.n}>1</div>
                <h3>Cliente chama no Instagram</h3>
                <p>Ele manda mensagem no Direct do jeito que já está acostumado. Nada de app novo para o cliente baixar.</p>
                <div className={styles.mini} aria-hidden="true"><div className={styles.b1}>Quero reservar pra sexta</div></div>
              </article>
              <article className={styles.passo}>
                <div className={styles.n}>2</div>
                <h3>AutoMesa entende e confirma sozinho</h3>
                <p>Pergunta data, período e quantas pessoas, respeita seus limites e confirma na hora.</p>
                <div className={styles.mini} aria-hidden="true"><div className={styles.b2}>Quantas pessoas?</div><div className={styles.ok}><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>Reserva confirmada</div></div>
              </article>
              <article className={styles.passo}>
                <div className={styles.n}>3</div>
                <h3>Reserva já entra no sistema</h3>
                <p>Aparece organizada no aplicativo da equipe, com nome, contato e quantidade de pessoas.</p>
                <div className={styles.mini} aria-hidden="true">
                  <div className={styles.linhaSis}><b>Marina Alves</b><span>4 pessoas</span></div>
                  <div className={styles.linhaSis}><b>Roberto Lima</b><span>2 pessoas</span></div>
                </div>
              </article>
            </div>
          </div>
        </section>

        {/* UM SÓ CÉREBRO */}
        <section className={styles.secao}>
          <div className={styles.miolo}>
            <div className={styles.cab}>
              <p className={styles.rotulo}>Um só cérebro</p>
              <h2>Pelo Instagram ou por link, é a mesma reserva.</h2>
              <p>Além do Direct, o AutoMesa tem um link externo que você envia por WhatsApp, coloca na bio, no site, onde quiser. O cliente reserva por ali, e tudo funciona com o mesmo cérebro: mesmos limites, mesmos horários e mesmos dias.</p>
            </div>
            <div className={styles.fluxo}>
              <div className={styles.entradas}>
                <div className={styles.entrada}><b>Direct do Instagram</b><small>O cliente conversa e o AutoMesa responde.</small></div>
                <div className={styles.entrada}><b>Link externo</b><small>O cliente escolhe a data e reserva na hora.</small>
                  <div className={styles.endereco}>automesa.com.br/seurestaurante</div>
                  <div className={styles.canais}><span>WhatsApp</span><span>Bio do Instagram</span><span>Site</span><span>Onde quiser</span></div>
                </div>
              </div>
              <div className={styles.seta} aria-hidden="true">→</div>
              <div className={styles.cerebroNo}>
                <div className={styles.nome}>AutoMesa</div>
                <p>As mesmas regras para todo caminho</p>
                <ul><li>Overbooking</li><li>Horário</li><li>Dias</li></ul>
              </div>
              <div className={styles.seta} aria-hidden="true">→</div>
              <div className={styles.saida}><b>Lista única</b><small>Tudo cai no mesmo aplicativo da equipe.</small></div>
            </div>
          </div>
        </section>

        {/* CONTROLES */}
        <section className={styles.secao}>
          <div className={styles.miolo}>
            <div className={styles.cab}>
              <p className={styles.rotulo}>O que ele controla por você</p>
              <h2>Você configura uma vez. Ele administra sozinho.</h2>
              <p>Controle de overbooking, controle de horário, controle de dias e controle de tudo num lugar só. Nada espalhado entre Direct, WhatsApp, telefone e papel.</p>
            </div>
            <div className={styles.controles}>
              <article className={styles.controle}>
                <div className={styles.barra} role="img" aria-label="Exemplo: jantar com 52 de 60 pessoas"><i></i><span>Jantar · 52 / 60 pessoas</span></div>
                <div><h3>Overbooking</h3><p>Defina a capacidade de cada período. Quando lota, o AutoMesa para de aceitar reserva, sem ninguém precisar avisar.</p></div>
              </article>
              <article className={styles.controle}>
                <div className={styles.chips} aria-hidden="true"><span className={`${styles.chip} ${styles.on}`}>Almoço</span><span className={`${styles.chip} ${styles.on}`}>Jantar</span><span className={styles.chip}>Brunch</span></div>
                <div><h3>Horário</h3><p>Escolha quais períodos recebem reserva e até que hora o cliente pode reservar no dia.</p></div>
              </article>
              <article className={styles.controle}>
                <div className={styles.chips} aria-hidden="true"><span className={`${styles.chip} ${styles.off}`}>Dom</span><span className={`${styles.chip} ${styles.on}`}>Seg</span><span className={`${styles.chip} ${styles.on}`}>Ter</span><span className={`${styles.chip} ${styles.on}`}>Qua</span><span className={`${styles.chip} ${styles.on}`}>Qui</span><span className={`${styles.chip} ${styles.on}`}>Sex</span><span className={`${styles.chip} ${styles.on}`}>Sáb</span></div>
                <div><h3>Dias</h3><p>Dia de folga, feriado ou evento: bloqueie e pronto. O cliente nem consegue escolher esse dia.</p></div>
              </article>
              <article className={styles.controle}>
                <div className={styles.origens} aria-hidden="true"><span className={styles.o}>Direct</span><span className={styles.o}>WhatsApp</span><span className={styles.o}>Telefone</span><span className={styles.o}>Papel</span><span className={styles.seta}>→</span><span className={styles.destino}>AutoMesa</span></div>
                <div><h3>Tudo num lugar só</h3><p>Uma lista única, sempre atualizada. Ninguém precisa lembrar onde cada reserva foi anotada.</p></div>
              </article>
            </div>
          </div>
        </section>

        {/* APLICATIVO PRÓPRIO */}
        <section className={`${styles.secao} ${styles.app}`}>
          <div className={styles.miolo}>
            <div className={styles.cab}>
              <p className={styles.rotulo}>Aplicativo próprio</p>
              <h2>As reservas do dia, em tempo real, na mão da equipe.</h2>
              <p>Quem vem, a que horas, para quantas pessoas. Sem abrir o Instagram e sem depender de uma pessoa só saber onde estão as reservas.</p>
              <p className={styles.vivo}><i aria-hidden="true"></i>Aviso no celular da equipe a cada reserva nova</p>
            </div>

            <div className={styles.celular} role="img" aria-label="Exemplo da tela de reservas do dia no aplicativo da equipe, com três reservas do jantar e a lotação do período.">
              <div className={styles.tela}>
                <div className={styles.appTopo}><b>Reservas</b><span>Hoje</span></div>
                <div className={styles.appAbas}><span>← Antigas</span><span className={styles.ativa}>Hoje</span><span>Futuras →</span></div>
                <div className={styles.appResumo}><div>Reservas hoje<b>3</b></div><div>Pessoas hoje<b>11</b></div></div>
                <div className={styles.appDia}>
                  <div className={styles.cabDia}><span className={styles.jantar}>Jantar</span><span>11 / 60 pessoas</span></div>
                  <div className={styles.res}><span className={styles.hora}>19:30</span><div className={styles.quem}>Marina Alves<small>@marina.alves</small></div><span className={styles.qtd}>4</span></div>
                  <div className={styles.res}><span className={styles.hora}>20:00</span><div className={styles.quem}>Roberto Lima<small>@roberto.lima</small></div><span className={styles.qtd}>2</span></div>
                  <div className={styles.res}><span className={styles.hora}>21:00</span><div className={styles.quem}>Fernanda Souza<small>@fer.souza</small></div><span className={styles.qtd}>5</span></div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* FECHAMENTO */}
        <section className={styles.fecho} id="contato">
          <div className={styles.miolo}>
            <h2>Pare de administrar reservas pelo Direct. <em>Deixe o AutoMesa fazer isso por você.</em></h2>
            <FormularioContato />
          </div>
        </section>
      </main>

      <footer className={styles.rodape}>
        <div className={styles.miolo}>
          <span>© {new Date().getFullYear()} AutoMesa</span>
          <a href={`mailto:${EMAIL_DE_CONTATO}`}>{EMAIL_DE_CONTATO}</a>
          <a href="/login">Entrar</a>
        </div>
      </footer>
    </div>
  );
}
