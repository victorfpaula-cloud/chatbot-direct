import { describe, expect, it } from "vitest";
import {
  corrigirReserva,
  entenderPedido,
  entenderQuantidade,
  entenderResposta,
  naoPedeReservaNova,
  pedeMesa,
  perguntaSeDa,
  soPedeReserva,
} from "@/lib/entenderReserva";

const HOJE = "2026-12-14"; // segunda-feira
const ler = (texto: string, hoje = HOJE) => entenderPedido(texto, hoje);

describe("entende tudo de uma vez", () => {
  it.each([
    ["Quero fazer uma reserva pra amanhã, 10 pessoas", { dataISO: "2026-12-15", pessoas: 10 }],
    ["Oi! Reserva de 7 lugares para sábado dia 19/12 às 19h, é aniversário de 15 anos", { dataISO: "2026-12-19", periodo: "jantar", horario: { h: 19, m: 0 }, pessoas: 7 }],
    ["reserva pra 8 pessoas, dia 01 de janeiro na sexta-feira", { dataISO: "2027-01-01", pessoas: 8 }],
    ["Queria reservar mesa pra dois hoje", { dataISO: HOJE, pessoas: 2 }],
    ["Boa noite, reserva para um casal, as 18hrs", { periodo: "jantar", horario: { h: 18, m: 0 }, pessoas: 2 }],
    ["Reserva para dia dez de janeiro, doze pessoas", { dataISO: "2027-01-10", pessoas: 12 }],
    ["reserva p/ almoço de domingo, 6 lugares", { dataISO: "2026-12-20", periodo: "almoco", pessoas: 6 }],
    ["Data: 19/12\nHorário: 19h30\nPessoas: 10", { dataISO: "2026-12-19", periodo: "jantar", horario: { h: 19, m: 30 }, pessoas: 10 }],
    ["mesa p 4 pra quinta às 8 da noite", { dataISO: "2026-12-17", periodo: "jantar", horario: { h: 20, m: 0 }, pessoas: 4 }],
    ["sábado 19, 10 pessoas", { dataISO: "2026-12-19", pessoas: 10 }],
    ["sábado 19h, 10 pessoas", { dataISO: "2026-12-19", periodo: "jantar", horario: { h: 19, m: 0 }, pessoas: 10 }],
    ["amanhã à noite, 3 adultos e duas crianças", { dataISO: "2026-12-15", periodo: "jantar", pessoas: 5 }],
    ["4 lugares (três adultos e uma criança) hj ao meio dia", { dataISO: HOJE, periodo: "almoco", horario: { h: 12, m: 0 }, pessoas: 4 }],
    ["10 pessoas, sendo 2 crianças, depois de amanhã", { dataISO: "2026-12-16", pessoas: 10 }],
    ["reserva dia 5", { dataISO: "2027-01-05" }],
    ["meu contato é 15 99999-8888, somos em 6", { pessoas: 6, whatsapp: "15 99999-8888" }],
    ["15999998888 3 pessoas", { pessoas: 3, whatsapp: "15999998888" }],
  ])("%s", (texto, esperado) => expect(ler(texto)).toEqual(esperado));

  it("na dúvida não chuta", () => {
    const vazias = [
      "Quero fazer uma reserva",
      "reserva sexta ou sábado",
      "reserva hoje ou amanhã",
      "reserva dia 19 ou 20",
      "reserva pra semana que vem",
      "reserva sábado do mês que vem",
      "hoje não dá, só no próximo sábado",
      "reserva dia 10 do mês que vem",
      "reserva 31/02",
      "reserva das 19h às 22h",
      "a mesa fica reservada até as 19h?",
      "reserva pra noite das amigas",
      "2 mesas de 4 pessoas",
      "10 a 12 pessoas",
      "7/8 pessoas",
      "10 pessoas e 2 crianças",
      "casal com filhos",
      "aniversário de 15 anos",
      "de segunda a sexta tem rodízio?",
      "aos sábados precisa reservar?",
      "Numa quarta-feira é necessário reservar?",
      "fiz uma reserva pra hoje às 19h, 4 pessoas",
      "não vou conseguir ir às 19:00",
    ];
    expect(vazias.filter((t) => Object.keys(ler(t)).length > 0)).toEqual([]);
  });

  it("esta semana ou a outra? Devolve os dois dias", () => {
    expect(ler("reserva pra segunda, 4 pessoas")).toEqual({ doisDias: [HOJE, "2026-12-21"], pessoas: 4 }); // hoje é segunda
    expect(ler("reserva pra sábado que vem à noite")).toEqual({ doisDias: ["2026-12-19", "2026-12-26"], periodo: "jantar" });
    expect(ler("próxima sexta-feira")).toEqual({ doisDias: ["2026-12-18", "2026-12-25"] });
    // Com o número do dia, ou a data, não há dúvida.
    expect(ler("sábado que vem, dia 26, 4 pessoas")).toEqual({ dataISO: "2026-12-26", pessoas: 4 });
    expect(ler("segunda que vem, 21/12")).toEqual({ dataISO: "2026-12-21" });
    expect(ler("hoje, segunda, 4 pessoas")).toEqual({ dataISO: HOJE, pessoas: 4 });
    expect(entenderResposta("pessoas", "somos 6, meu niver é segunda", HOJE)).toEqual({ pessoas: 6 });
  });

  it("dia da semana que não bate com a data vira pergunta", () => {
    expect(ler("reserva sábado 20/12, 4 pessoas")).toEqual({ diaTrocado: { dataISO: "2026-12-20", diaFalado: 6 }, pessoas: 4 });
  });

  it("só na pergunta da data aceita número solto, ponto e traço", () => {
    for (const texto of ["19", "19/12.", "19.12", "19-12", "19 /12", "dia 19 de dezembro", "pro 19"]) {
      expect(entenderPedido(texto, HOJE, true).dataISO).toBe("2026-12-19");
    }
    expect(ler("reserva 19")).toEqual({});
  });
});

describe("quantas pessoas", () => {
  it("nunca usa o número de uma data ou de um horário", () => {
    const semTotal = ["quero mudar pro dia 20/12", "não vou conseguir ir às 19:00", "20/12", "mudar pras 20", "pro 20", "vamos atrasar 20 minutos", "15 99999-8888", "15999998888", "mais 2 pessoas", "adicionar 2 pessoas", "2 mesas de 4", "2 dias atrás", "quero fazer uma reserva", "dá pra segurar até 7e30?", "só vale se chegar até as 19", "daqui a 2 horas", "posso levar 2 crianças?", "eu, meu marido e 2 filhos"];
    expect(semTotal.filter((t) => entenderQuantidade(t, HOJE) !== null)).toEqual([]);
  });
  it("aceita número solto e por extenso", () => {
    expect(["15", "umas 10", "somos em doze", "para 2", "uma", "eu e meu marido", "5 pessoas dia 20/12", "6, com 2 crianças"].map((t) => entenderQuantidade(t, HOJE))).toEqual([15, 10, 12, 2, 1, 2, 5, 6]);
  });
  it("na mudança vale o número novo", () => {
    expect(["de 4 pra 6", "de 9 pessoas para 4", "ao invés de 8 pessoas, serão 9", "aumentar pra 6 pessoas", "eram 4, agora são 5", "umas 10 mais ou menos"].map((t) => entenderQuantidade(t, HOJE))).toEqual([6, 4, 9, 6, 5, 10]);
  });
});

describe("pede mesa sem escrever a palavra certa", () => {
  it("reserva escrita errado vira a palavra certa, e só ela", () => {
    const erradas = ["resevar", "Resrva", "reserve", "rezervar", "recerva", "resrevar", "reserv", "eserva", "reservr", "resevas", "resevando"];
    expect(erradas.filter((p) => !/^reserva(?:r|s|ndo)?$/.test(corrigirReserva(p)))).toEqual([]);
    expect(corrigirReserva("Oi, dá pra resevar uma mesa pra amanhã?")).toBe("Oi, dá pra reservar uma mesa pra amanhã?");
    for (const frase of ["quero reservar", "preservar", "reservei ontem", "resolva isso", "a receita é reversa", "releva"]) {
      expect(corrigirReserva(frase)).toBe(frase);
    }
  });
  it("pedido de mesa", () => {
    const pede = [
      "Queria uma mesa", "Mesa para 6 pessoas", "Boa noite! mesa pra dois", "Uma mesa para hoje, 5 pessoas", "mesa p/ 4", "mesa de 6 lugares hoje à noite",
      "gostaria de uma mesa pra 6", "tem como separar uma mesa pra sexta?", "vcs conseguem guardar uma mesa?", "me arruma uma mesinha pra dois", "queria uma mesa de canto",
    ];
    expect(pede.filter((t) => !pedeMesa(t))).toEqual([]);
    const naoPede = [
      "estou na mesa 12", "pode ser na mesa da janela?", "vocês enfeitam a mesa?", "não tem mais nenhuma mesa vaga?", "queria trocar de mesa", "a mesa pra 4 está confirmada?",
      "mesa para 4 confirmada?", "tem mesa disponível ou qual o tempo de espera?", "quanto fica uma mesa pra 4?", "quero uma mesa de frios", "mesa de doces pra 30 pessoas",
      "tem mesa de sinuca?", "reservei uma mesa pra 3, consigo aumentar?", "guarda uma mesa que já tô chegando", "queria uma mesa pro meu aniversário", "quero uma sobremesa",
      "não consigo uma mesa nunca", "queria uma mesa agora",
    ];
    expect(naoPede.filter(pedeMesa)).toEqual([]);
  });
  it("'é possível?' só se responde depois do dia e das pessoas; pergunta de verdade é outra coisa", () => {
    expect(["É possível?", "tem como?", "Dá?", "ainda tem vaga?", "vcs conseguem?", "será que tem lugar?", "Pode ser?"].filter((t) => !perguntaSeDa(t))).toEqual([]);
    expect(["tem estacionamento?", "tem mesa na parte coberta?", "dá pra pagar no pix?", "pode ser sábado?", "tem como levar bolo?", "?", "possível"].filter(perguntaSeDa)).toEqual([]);
  });
});

describe("resposta a cada pergunta", () => {
  it("aceita a resposta curta da etapa", () => {
    expect(entenderResposta("horario_livre", "umas 8", HOJE)).toEqual({ horario: { h: 8, m: 0 } });
    expect(entenderResposta("horario_livre", "19.30", HOJE)).toEqual({ horario: { h: 19, m: 30 } });
    expect(entenderResposta("horario_livre", "10 pessoas", HOJE)).toEqual({ pessoas: 10 });
    expect(entenderResposta("periodo", "noite", HOJE)).toEqual({ periodo: "jantar" });
    expect(entenderResposta("periodo", "boa noite", HOJE)).toEqual({});
    expect(entenderResposta("pessoas", "15 99999-8888", HOJE)).toEqual({ whatsapp: "15 99999-8888" });
    expect(entenderResposta("pessoas", "4 pessoas, meu aniversário é dia 30", HOJE)).toEqual({ pessoas: 4 });
    expect(entenderResposta("pessoas", "Quanto custa hoje?", HOJE)).toEqual({});
    expect(entenderResposta("data", "Quanto custa hoje?", HOJE)).toEqual({ dataISO: HOJE });
  });
  it("sabe quando a palavra reserva não é um pedido novo", () => {
    const naoPede = ["quero cancelar minha reserva", "Preciso desmarcar a reserva", "eu já fiz a reserva", "minha reserva está confirmada?", "vamos sem reserva", "tem como ir sem reservar?"];
    expect(naoPede.filter((t) => !naoPedeReservaNova(t))).toEqual([]);
    const pede = ["quero fazer uma reserva", "quero garantir minha reserva pra hoje", "não tenho reserva, consigo hoje?", "ainda tem reserva pra hoje?", "precisa reservar?"];
    expect(pede.filter(naoPedeReservaNova)).toEqual([]);
    expect(["Reserva", "Olá, bom dia! Gostaria de fazer uma reserva", "Reserva de Mesas"].every(soPedeReserva)).toBe(true);
    expect(["quero reservar a mesa perto da janela", "reservar no primeiro salão, por favor"].some(soPedeReserva)).toBe(false);
  });
});
