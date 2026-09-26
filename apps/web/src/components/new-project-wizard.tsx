"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  Boxes,
  Check,
  CheckCircle2,
  Code2,
  FileArchive,
  FilePlus2,
  Gauge,
  GitBranch,
  GitFork,
  GitPullRequest,
  Layers3,
  LockKeyhole,
  PackageCheck,
  ShieldCheck,
  Sparkles,
  UploadCloud,
  WalletCards,
} from "lucide-react";

type Journey = "GREENFIELD" | "EXISTING_CODEBASE";
type ExistingSource = "GITHUB" | "ZIP";

const stackOptions = ["Next.js", "React", "Hono", "Node.js", "PostgreSQL", "Redis"];

const journeyCopy = {
  GREENFIELD: {
    eyebrow: "Ideia sem código",
    title: "Começar um produto do zero",
    description:
      "Escolha a stack e receba uma aplicação criada com Better-T-Stack, já acompanhada do Terraform recomendado.",
    delivery: "Projeto novo + Terraform",
    icon: FilePlus2,
  },
  EXISTING_CODEBASE: {
    eyebrow: "Base existente",
    title: "Adicionar infra ao meu código",
    description:
      "Conecte um repositório GitHub ou envie um ZIP. O infrAI analisa manifests e estrutura e devolve a base com Terraform incorporado.",
    delivery: "Código analisado + Terraform",
    icon: GitBranch,
  },
} satisfies Record<
  Journey,
  {
    eyebrow: string;
    title: string;
    description: string;
    delivery: string;
    icon: typeof FilePlus2;
  }
>;

export function NewProjectWizard() {
  const [journey, setJourney] = useState<Journey | null>(null);
  const [step, setStep] = useState(0);
  const [finished, setFinished] = useState(false);
  const [name, setName] = useState("Minha nova ideia");
  const [productType, setProductType] = useState("Aplicação web");
  const [description, setDescription] = useState(
    "Uma plataforma para organizar pedidos, clientes e pagamentos em um só lugar.",
  );
  const [stack, setStack] = useState(["Next.js", "PostgreSQL"]);
  const [existingSource, setExistingSource] = useState<ExistingSource>("GITHUB");
  const [githubConnected, setGithubConnected] = useState(false);
  const [repository, setRepository] = useState("ana-demo/agendafacil-api");
  const [branch, setBranch] = useState("main");
  const [sourceFile, setSourceFile] = useState("");
  const [users, setUsers] = useState(5000);
  const [budget, setBudget] = useState(150);

  const steps = useMemo(
    () => [
      { label: "Projeto", icon: Layers3 },
      journey === "EXISTING_CODEBASE"
        ? { label: "Código", icon: FileArchive }
        : { label: "Stack", icon: Code2 },
      { label: "Demanda", icon: Gauge },
      { label: "Revisar", icon: CheckCircle2 },
    ],
    [journey],
  );

  const canContinue =
    step === 0
      ? name.trim().length > 0 && description.trim().length > 0
      : step === 1
        ? journey === "GREENFIELD"
          ? stack.length > 0
          : existingSource === "GITHUB"
            ? githubConnected && repository.length > 0 && branch.length > 0
            : sourceFile.length > 0
        : true;

  function toggleStack(value: string) {
    setStack((current) =>
      current.includes(value)
        ? current.filter((item) => item !== value)
        : [...current, value],
    );
  }

  function selectJourney(value: Journey) {
    setJourney(value);
    setStep(0);
    setFinished(false);
    if (value === "EXISTING_CODEBASE" && name === "Minha nova ideia") {
      setName("Projeto existente");
    }
  }

  function resetJourney() {
    setJourney(null);
    setStep(0);
    setFinished(false);
  }

  if (!journey) {
    return (
      <div className="wizard-page journey-page">
        <header className="journey-header">
          <div>
            <Link href="/" className="back-link">
              <ArrowLeft size={16} /> Projetos
            </Link>
            <p className="eyebrow">Nova geração</p>
            <h1>
              De onde o seu
              <br />
              <em>projeto começa?</em>
            </h1>
          </div>
          <p>
            Os dois caminhos terminam no mesmo lugar: arquitetura explicada, custo estimado e
            Terraform pronto para revisão.
          </p>
        </header>

        <section className="journey-options" aria-label="Escolha a origem do projeto">
          {(Object.entries(journeyCopy) as [Journey, (typeof journeyCopy)[Journey]][]).map(
            ([value, option], index) => {
              const Icon = option.icon;
              return (
                <button key={value} type="button" onClick={() => selectJourney(value)}>
                  <span className="journey-number">0{index + 1}</span>
                  <span className="journey-icon"><Icon size={27} /></span>
                  <span className="eyebrow">{option.eyebrow}</span>
                  <strong>{option.title}</strong>
                  <small>{option.description}</small>
                  <span className="journey-delivery">
                    <PackageCheck size={16} /> {option.delivery} <ArrowRight size={17} />
                  </span>
                </button>
              );
            },
          )}
        </section>

        <section className="generation-pipeline" aria-label="Pipeline de geração">
          <div><span>01</span><strong>Entender</strong><small>ideia ou código</small></div>
          <i />
          <div><span>02</span><strong>Recomendar</strong><small>infra e custo</small></div>
          <i />
          <div><span>03</span><strong>Gerar</strong><small>Terraform</small></div>
          <i />
          <div><span>04</span><strong>Validar</strong><small>sem provisionar</small></div>
        </section>
      </div>
    );
  }

  const currentJourney = journeyCopy[journey];

  if (finished) {
    return (
      <div className="wizard-page wizard-finished">
        <span className="success-orbit" aria-hidden="true"><PackageCheck size={34} /></span>
        <p className="eyebrow">Fluxo visual concluído</p>
        <h1>
          {journey === "GREENFIELD"
            ? "Seu projeto está pronto para ser gerado."
            : "Sua base está pronta para receber infraestrutura."}
        </h1>
        <p>
          {journey === "EXISTING_CODEBASE" && existingSource === "GITHUB"
            ? <>O fluxo final criará uma branch isolada e abrirá um pull request com <code>infra/terraform</code>, relatório e validações — sem alterar a branch principal.</>
            : <>O fluxo final entregará um ZIP com a aplicação, a pasta <code>infra/terraform</code>, o relatório das decisões e o resultado das validações — sem executar deploy.</>}
        </p>
        <div className="finished-summary">
          <span><strong>{name}</strong><small>{currentJourney.eyebrow}</small></span>
          <span><strong>{users.toLocaleString("pt-BR")}</strong><small>usuários/mês</small></span>
          <span><strong>US$ {budget}</strong><small>orçamento mensal</small></span>
        </div>
        <div className="finished-actions">
          <button className="secondary-action" type="button" onClick={() => setFinished(false)}>
            <ArrowLeft size={17} /> Revisar dados
          </button>
          <button className="primary-action" type="button" onClick={resetJourney}>
            Nova geração <ArrowRight size={17} />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="wizard-page">
      <header className="wizard-header">
        <div>
          <button type="button" className="back-link button-link" onClick={resetJourney}>
            <ArrowLeft size={16} /> Trocar jornada
          </button>
          <p className="eyebrow">{currentJourney.eyebrow}</p>
          <h1>
            {journey === "GREENFIELD" ? "Da ideia ao código." : "Do código à nuvem."}
            <br />
            <em>Com Terraform revisável.</em>
          </h1>
        </div>
        <p>{currentJourney.description}</p>
      </header>

      <ol className="wizard-steps" aria-label="Etapas do formulário">
        {steps.map((item, index) => {
          const Icon = item.icon;
          return (
            <li key={item.label} data-active={index === step || undefined} data-done={index < step || undefined}>
              <span>{index < step ? <Check size={15} /> : <Icon size={16} />}</span>
              <div><small>0{index + 1}</small><strong>{item.label}</strong></div>
              {index < steps.length - 1 ? <i /> : null}
            </li>
          );
        })}
      </ol>

      <div className="wizard-layout">
        <section className="wizard-form" aria-live="polite">
          {step === 0 ? (
            <div className="form-step">
              <div className="form-step-heading"><span>01</span><div><h2>{journey === "GREENFIELD" ? "Que produto você quer construir?" : "Que produto existe nesta base?"}</h2><p>Comece pelo problema. A infraestrutura será derivada depois.</p></div></div>
              <label>Nome do projeto<input value={name} onChange={(event) => setName(event.target.value)} /></label>
              <label>Tipo de produto<select value={productType} onChange={(event) => setProductType(event.target.value)}><option>Aplicação web</option><option>API SaaS</option><option>E-commerce</option><option>Portal de conteúdo</option><option>Aplicativo mobile</option></select></label>
              <label>Descreva o produto<textarea rows={5} value={description} onChange={(event) => setDescription(event.target.value)} /></label>
            </div>
          ) : null}

          {step === 1 && journey === "GREENFIELD" ? (
            <div className="form-step">
              <div className="form-step-heading"><span>02</span><div><h2>Escolha a base da aplicação.</h2><p>O infrAI traduzirá a combinação compatível para o Better-T-Stack.</p></div></div>
              <fieldset className="stack-fieldset"><legend>Tecnologias do projeto</legend><div className="stack-options">{stackOptions.map((option) => <button type="button" key={option} data-selected={stack.includes(option) || undefined} onClick={() => toggleStack(option)}><span>{stack.includes(option) ? <Check size={14} /> : null}</span>{option}</button>)}</div></fieldset>
              <div className="form-note"><Boxes size={19} /><p><strong>Dois geradores, uma entrega.</strong><br />Better-T-Stack cria a aplicação; o infrAI adiciona o Terraform adequado à recomendação.</p></div>
            </div>
          ) : null}

          {step === 1 && journey === "EXISTING_CODEBASE" ? (
            <div className="form-step">
              <div className="form-step-heading"><span>02</span><div><h2>Conecte a base de código.</h2><p>Use um repositório autorizado ou envie um ZIP como alternativa.</p></div></div>
              <div className="source-method-switch" role="group" aria-label="Origem da base existente">
                <button type="button" data-selected={existingSource === "GITHUB" || undefined} onClick={() => setExistingSource("GITHUB")}><GitFork size={17} /> GitHub</button>
                <button type="button" data-selected={existingSource === "ZIP" || undefined} onClick={() => setExistingSource("ZIP")}><FileArchive size={17} /> Arquivo ZIP</button>
              </div>

              {existingSource === "GITHUB" ? (
                <div className="github-connect-panel">
                  <div className="github-panel-heading">
                    <span><GitFork size={25} /></span>
                    <div><strong>GitHub App do infrAI</strong><small>Acesso somente aos repositórios escolhidos por você.</small></div>
                    <LockKeyhole size={18} />
                  </div>
                  {!githubConnected ? (
                    <div className="github-connect-action">
                      <p>Conecte uma conta ou organização para selecionar o repositório sem enviar arquivos manualmente.</p>
                      <button className="primary-action" type="button" onClick={() => setGithubConnected(true)}><GitFork size={17} /> Simular conexão</button>
                      <small>Prévia visual. O GitHub App real ainda precisa de App ID, chave privada e webhook secret.</small>
                    </div>
                  ) : (
                    <div className="repository-picker">
                      <div className="connection-state"><span><i /> Conectado como ana-demo</span><button type="button" onClick={() => setGithubConnected(false)}>Desconectar</button></div>
                      <label>Repositório<select value={repository} onChange={(event) => setRepository(event.target.value)}><option>ana-demo/agendafacil-api</option><option>ana-demo/loja-aurora</option></select></label>
                      <label>Branch de origem<select value={branch} onChange={(event) => setBranch(event.target.value)}><option>main</option><option>develop</option></select></label>
                      <div className="pull-request-preview"><GitPullRequest size={18} /><p><strong>Entrega por pull request</strong><small>O infrAI criará uma branch própria. Você revisa antes do merge.</small></p></div>
                    </div>
                  )}
                </div>
              ) : (
                <label className="upload-zone">
                  <input
                    type="file"
                    accept=".zip,application/zip"
                    onChange={(event) => setSourceFile(event.target.files?.[0]?.name ?? "")}
                  />
                  <UploadCloud size={30} />
                  <strong>{sourceFile || "Selecionar arquivo .zip"}</strong>
                  <small>{sourceFile ? "Arquivo pronto para análise estática" : "Manifests, lockfiles e configurações serão inspecionados"}</small>
                </label>
              )}
              <div className="source-checks">
                <span><ShieldCheck size={16} /> Sem executar scripts</span>
                <span><Code2 size={16} /> Sem enviar secrets à LLM</span>
                <span><GitBranch size={16} /> Sem commit direto na branch principal</span>
              </div>
            </div>
          ) : null}

          {step === 2 ? (
            <div className="form-step">
              <div className="form-step-heading"><span>03</span><div><h2>Qual é a demanda esperada?</h2><p>Esses limites orientam arquitetura, dimensionamento e custo.</p></div></div>
              <label className="range-field"><span><b>Usuários mensais estimados</b><strong>{users.toLocaleString("pt-BR")}</strong></span><input type="range" min="100" max="50000" step="100" value={users} onChange={(event) => setUsers(Number(event.target.value))} /><small>100 <i /> 50 mil</small></label>
              <label className="range-field"><span><b>Orçamento mensal em dólar</b><strong>US$ {budget}</strong></span><input type="range" min="20" max="1000" step="10" value={budget} onChange={(event) => setBudget(Number(event.target.value))} /><small>US$ 20 <i /> US$ 1.000</small></label>
              <div className="form-note"><WalletCards size={19} /><p><strong>O orçamento é um limite, não uma meta.</strong><br />A estimativa continua determinística e separada da LLM.</p></div>
            </div>
          ) : null}

          {step === 3 ? (
            <div className="form-step review-step">
              <div className="form-step-heading"><span>04</span><div><h2>Confira a entrada da geração.</h2><p>Recomendação, custo e Terraform usarão o mesmo retrato versionado.</p></div></div>
              <dl>
                <div><dt>Projeto</dt><dd><strong>{name}</strong><small>{productType}</small></dd><button type="button" onClick={() => setStep(0)}>Editar</button></div>
                <div><dt>{journey === "GREENFIELD" ? "Stack" : "Código"}</dt><dd><strong>{journey === "GREENFIELD" ? stack.join(" · ") || "Não informada" : existingSource === "GITHUB" ? repository : sourceFile}</strong><small>{journey === "GREENFIELD" ? `${stack.length} tecnologias selecionadas` : existingSource === "GITHUB" ? `GitHub · branch ${branch}` : "ZIP · análise estática isolada"}</small></dd><button type="button" onClick={() => setStep(1)}>Editar</button></div>
                <div><dt>Demanda</dt><dd><strong>{users.toLocaleString("pt-BR")} usuários/mês</strong><small>Orçamento de US$ {budget}/mês</small></dd><button type="button" onClick={() => setStep(2)}>Editar</button></div>
                <div><dt>Entrega</dt><dd><strong>{journey === "EXISTING_CODEBASE" && existingSource === "GITHUB" ? "Pull request com Terraform" : currentJourney.delivery}</strong><small>{journey === "EXISTING_CODEBASE" && existingSource === "GITHUB" ? "Branch isolada para revisão" : "ZIP com relatório de validação"}</small></dd></div>
              </dl>
              <div className="review-consent"><ShieldCheck size={20} /><p>O infrAI irá gerar e validar os arquivos, mas não conectará na sua conta de nuvem nem executará <code>terraform apply</code>.</p></div>
            </div>
          ) : null}

          <footer className="wizard-actions">
            <button className="secondary-action" type="button" disabled={step === 0} onClick={() => setStep((current) => Math.max(0, current - 1))}><ArrowLeft size={17} /> Voltar</button>
            {step < steps.length - 1 ? <button className="primary-action" type="button" disabled={!canContinue} onClick={() => setStep((current) => Math.min(steps.length - 1, current + 1))}>Continuar <ArrowRight size={17} /></button> : <button className="primary-action" type="button" onClick={() => setFinished(true)}><Sparkles size={17} /> Preparar geração</button>}
          </footer>
        </section>

        <aside className="context-preview">
          <p className="eyebrow">Artefato previsto</p>
          <h2>{name || "Projeto sem nome"}</h2>
          <p>{description}</p>
          <dl>
            <div><dt>Origem</dt><dd>{currentJourney.eyebrow}</dd></div>
            <div><dt>Escala</dt><dd>{users.toLocaleString("pt-BR")} / mês</dd></div>
            <div><dt>Teto</dt><dd>US$ {budget} / mês</dd></div>
          </dl>
          <div className="artifact-tree">
            <span>projeto/</span>
            <span>├─ aplicação/</span>
            <span className="tree-signal">├─ infra/terraform/</span>
            <span>├─ INFRAI_REPORT.md</span>
            <span>└─ infrai.manifest.json</span>
          </div>
          <div className="preview-foot">
            <span><i /> Sem provisionamento</span>
            <small>
              {journey === "EXISTING_CODEBASE" && existingSource === "GITHUB"
                ? "Pull request após validação"
                : "Download após validação"}
            </small>
          </div>
        </aside>
      </div>
    </div>
  );
}
