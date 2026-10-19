/** Local discovery: no project or model request is needed before an idea exists. */
export type Discovery = {
  answers: string[];
  turns: Array<{ question: string; answer: string }>;
  question: string;
  description: string | null;
};

const QUESTIONS = [
  "Vamos encontrar uma ideia juntos. Que problema do seu dia a dia ou área de interesse você gostaria de explorar? Pode ser trabalho, estudos, um hobby ou um negócio.",
  "Quem usaria essa solução e em que situação ela ajudaria?",
  "Qual seria a principal coisa que essa pessoa conseguiria fazer na primeira versão?",
] as const;

function plain(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
}

function uncertain(text: string): boolean {
  return /\b(?:nao (?:sei|(?:tenho|temos) (?:(?:nenhuma?|uma) )?(?:ideia|objetivo)|defini|decidi)|sem (?:nenhuma? )?ideia|nenhuma? ideia|qualquer (?:coisa|ideia)|tanto faz|(?:pode )?decid(?:a|e|ir) por mim|(?:ia|voce) (?:decid\w*|escolh\w*)|me (?:de|sugira) (?:uma )?ideia)\b/.test(
    plain(text),
  );
}

/** A generic wish to build an app is not yet a product description. */
export function needsIdeaDiscovery(text: string): boolean {
  // A concrete idea after "mas" can supersede an uncertain preamble.
  const value =
    plain(text)
      .split(/\bmas\b|[.!?;]/)
      .at(-1)
      ?.trim() || plain(text);
  const concrete =
    /\b(?:app|aplicativo|aplicacao|sistema|site|plataforma|saas|software|produto|api|backend|frontend|servico|loja|marketplace|jogo|dashboard|portal|blog|landing page|e-commerce|ecommerce)\b\s+(?:(?:de|do|da|para|pra|que|voltad[oa] a|tipo)\s+)?(.+)/.exec(
      value,
    );
  if (
    concrete &&
    !uncertain(concrete[1]!) &&
    !/^(?:novo|nova|legal|incrivel|simples|qualquer|do zero|ainda|em mente|em producao|no ar)(?:\s|$)/.test(
      concrete[1]!,
    )
  )
    return false;
  return true;
}

export function beginDiscovery(): Discovery {
  return { answers: [], turns: [], question: QUESTIONS[0], description: null };
}

export function answerDiscovery(current: Discovery, raw: string): Discovery {
  const answer = raw.trim();
  if (current.description !== null || !answer) return current;
  const turns = [...current.turns, { question: current.question, answer }];
  // Choosing the stack or agreeing does not answer a product question.
  if (
    uncertain(answer) ||
    /^(?:sim|nao|ok|pode|claro|oi|ola|quero um app|crie um app)[.!?]*$/.test(
      plain(answer),
    ) ||
    answer.replace(/[^\p{L}\p{N}]/gu, "").length < 4
  ) {
    return {
      ...current,
      turns,
      question: `Tudo bem, podemos ir aos poucos. ${QUESTIONS[current.answers.length]}`,
    };
  }
  const answers = [...current.answers, answer];
  const description =
    answers.length === QUESTIONS.length
      ? `Objetivo ou problema: ${answers[0]}\nPúblico e contexto de uso: ${answers[1]}\nFuncionalidade principal da primeira versão: ${answers[2]}`
      : null;
  return {
    answers,
    turns,
    question: description === null ? QUESTIONS[answers.length]! : "",
    description,
  };
}
