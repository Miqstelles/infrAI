import { ideaKickoffMessage, codeKickoffMessage } from "../src/lib/kickoff";
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  answerDiscovery,
  beginDiscovery,
  needsIdeaDiscovery,
} from "../src/lib/idea-discovery";
import {
  IDEA_REPLY,
  mentionsExistingApp,
  openingReply,
  saysHasCode,
  typingDelay,
} from "../src/lib/chat-opening";

test("should recognize messages about a product that already exists", () => {
  // Arrange
  const messages = [
    "tenho um app de agendamento, qual seria a melhor infra para isso?",
    "Já tenho um sistema em PHP e quero sair da hospedagem compartilhada",
    "meu código está no GitHub, dá para analisar?",
    "Nossa plataforma já está no ar com 5 mil usuários",
    "Temos um SaaS rodando em produção na Heroku",
    "Quero migrar da Vercel para a AWS",
    "o backend já existe, falta o front",
    "Tenho um app em produção, mas não tenho repositório",
    "já tenho o código pronto, só falta a infra",
    "O repositório está no GitLab",
    "Ainda não tenho meu app publicado, mas ele está pronto para deploy",
    "o app já está pronto, falta subir",
  ];

  // Act
  const target = messages.filter((message) => !mentionsExistingApp(message));

  // Assert
  assert.deepEqual(target, []);
});

test("should keep new ideas on the idea path", () => {
  // Arrange
  const messages = [
    "Crie um app que seja como um to-do list para organizar minhas tarefas",
    "tenho uma ideia de app de receitas para compartilhar com amigos",
    "Quero colocar no ar um marketplace de artesanato",
    "Quero criar meu app de agendamento para barbearias",
    "quero criar o meu site de portfólio e colocar em produção logo",
    "Ainda não tenho código, é um app de enquetes",
    "tenho um app em mente, mas não tenho código nenhum",
    "tenho um app em mente para barbearias",
    "não tenho um app ainda, quero criar do zero",
    "Ainda não tenho meu app",
    "não tenho meu código no GitHub ainda",
    "Quero criar um app que integra com GitHub",
    "Quero um app que gera código para professores",
    "Não quero migrar nada, quero um app novo",
    "Ainda não está no ar, é só um protótipo no Figma",
    "Ainda não está pronto, é só uma ideia",
    "Quero que o app esteja pronto até março",
    "O protótipo está pronto no Figma, mas ainda não tenho app",
  ];

  // Act
  const target = messages.filter((message) => mentionsExistingApp(message));

  // Assert
  assert.deepEqual(target, []);
});

test("should name the product the person said they have", () => {
  // Arrange
  const message = "Tenho um app de agendamento, qual seria a melhor infra?";

  // Act
  const target = openingReply(message);

  // Assert
  assert.equal(target.existing, true);
  assert.match(
    target.reply,
    /^Legal, então você já tem um app\. Já existe código\?/,
  );
});

test("should use the right article for feminine products", () => {
  // Arrange
  const message = "minha aplicação já está rodando no meu servidor";

  // Act
  const target = openingReply(message).reply;

  // Assert
  assert.match(target, /^Legal, então você já tem uma aplicação\./);
});

test("should fall back to a generic intro when no product word appears", () => {
  // Arrange
  const message = "O código está no GitHub, qual a melhor infra?";

  // Act
  const target = openingReply(message).reply;

  // Assert
  assert.match(target, /^Legal, parece que você já tem algo em andamento\./);
});

test("should keep the stack question for a new idea", () => {
  // Arrange
  const message = "Um app de lista de compras compartilhada";

  // Act
  const target = openingReply(message);

  // Assert
  assert.deepEqual(target, { existing: false, reply: IDEA_REPLY });
});

test("should read typed answers about the code", () => {
  // Arrange
  const answers: Array<[string, boolean]> = [
    ["sim", true],
    ["Sim, está no GitHub", true],
    ["tenho", true],
    ["já tenho o repositório", true],
    ["não", false],
    ["ainda não", false],
    ["Estou sem código", false],
    ["nenhum código ainda", false],
    ["Tenho código, mas estou sem acesso ao GitHub", true],
    ["Ainda estou planejando o código", false],
    ["Tenho código, mas estou planejando a infraestrutura", true],
    ["vou começar o código mês que vem", false],
    ["acho que não", false],
    ["não sei", false],
    ["só a ideia por enquanto", false],
    ["talvez", false],
  ];

  // Act
  const target = answers.filter(
    ([answer, expected]) => saysHasCode(answer) !== expected,
  );

  // Assert
  assert.deepEqual(target, []);
});

test("should type between one and three seconds", () => {
  // Arrange
  const replies = ["", "Oi", IDEA_REPLY, "x".repeat(2000)];

  // Act
  const target = replies.map(typingDelay);

  // Assert
  assert.ok(target.every((delay) => delay >= 1000 && delay <= 3000));
  assert.ok(target[2]! > target[1]!);
});

test("should ask locally when no product idea has been provided", () => {
  // Arrange
  const messages = [
    "nao tenho nenhuma ideia ainda",
    "Não sei o que criar",
    "quero criar um app",
    "Olá, pode me ajudar?",
    "Pode decidir por mim",
    "Quero um sistema novo",
    "Me dê uma ideia de aplicativo",
    "Tenho uma ideia",
  ];

  // Act
  const target = messages.filter((message) => !needsIdeaDiscovery(message));

  // Assert
  assert.deepEqual(target, []);
});

test("should preserve concrete ideas including an uncertain preamble", () => {
  // Arrange
  const messages = [
    "Crie um app que seja como um to-do list para organizar minhas tarefas",
    "Um app de lista de compras compartilhada",
    "Quero um marketplace de artesanato",
    "Uma landing page para minha barbearia",
    "Ainda não tenho uma ideia completa, mas quero um sistema de agendamento para dentistas",
    "Um jogo de corrida",
  ];

  // Act
  const target = messages.filter(needsIdeaDiscovery);

  // Assert
  assert.deepEqual(target, []);
});

test("should collect discovery answers before allowing the stack decision", () => {
  // Arrange
  const initial = beginDiscovery();

  // Act
  const problem = answerDiscovery(
    initial,
    "Organizar os agendamentos da barbearia",
  );
  const audience = answerDiscovery(
    problem,
    "Barbeiros e clientes que marcam pelo WhatsApp",
  );
  const target = answerDiscovery(audience, "Reservar um horário sem conflitos");

  // Assert
  assert.equal(initial.description, null);
  assert.equal(problem.description, null);
  assert.equal(audience.description, null);
  assert.match(problem.question, /Quem usaria/);
  assert.match(audience.question, /primeira versão/);
  assert.equal(
    target.description,
    "Objetivo ou problema: Organizar os agendamentos da barbearia\nPúblico e contexto de uso: Barbeiros e clientes que marcam pelo WhatsApp\nFuncionalidade principal da primeira versão: Reservar um horário sem conflitos",
  );
  assert.equal(target.turns.length, 3);
  assert.equal(target.question, "");
  assert.equal(answerDiscovery(target, "outra resposta"), target);
});

test("should keep asking when replies only delegate to AI or remain vague", () => {
  // Arrange
  const initial = beginDiscovery();
  const replies = [
    "não sei",
    "tanto faz",
    "pode decidir por mim",
    "sim",
    "IA escolhe",
    "ok",
    "oi",
  ];

  // Act
  const target = replies.reduce(answerDiscovery, initial);

  // Assert
  assert.equal(target.description, null);
  assert.deepEqual(target.answers, []);
  assert.equal(target.turns.length, replies.length);
  assert.match(target.question, /problema do seu dia a dia/);
  assert.equal(answerDiscovery(initial, "  "), initial);
});

test("should require answers before architecture in idea and repository kickoffs", () => {
  // Arrange
  const messages = [ideaKickoffMessage("IA decide"), codeKickoffMessage()];

  // Act
  const target = messages.join("\n");

  // Assert
  assert.doesNotMatch(
    target,
    /primeira proposta antes de fazer perguntas|assuma valores razoáveis|Consulte o catálogo/,
  );
  assert.ok(
    messages.every((message) => message.includes("perguntar_ao_usuario")),
  );
  assert.match(target, /uma pergunta/);
});
