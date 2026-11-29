import { randomUUID } from "node:crypto";

// Only called by the localhost demo server; never imports AWS clients.
const states = new Map();
const ssoAuthorizations = new Map();
const consoleAuthorizations = new Map();
export async function handleDemoDeployments({
  req,
  res,
  path,
  project,
  artifacts,
  origin,
  send,
  readBody,
}) {
  const prefix = `/projects/${project.id}/deployments`;
  if (path !== prefix && !path.startsWith(`${prefix}/`)) return false;
  if (!states.has(project.id)) {
    const connection = {
      id: randomUUID(),
      oidcIssuer: "https://demo.example.test/v1/deployments/oidc",
      accountId: "123456789012",
      region: "sa-east-1",
      verifiedAt: new Date().toISOString(),
    };
    states.set(project.id, {
      enabled: true,
      demo: true,
      project,
      connections: [connection],
      environments: [
        {
          id: randomUUID(),
          name: "demonstração",
          connection,
          hasResources: false,
          needsReview: false,
          runs: [],
        },
      ],
      artifacts: [
        {
          id: randomUUID(),
          sourceKind: "terraform",
          createdAt: new Date().toISOString(),
        },
      ],
    });
  }
  const state = states.get(project.id);
  if (artifacts.length) state.artifacts = artifacts;
  const action = path.slice(prefix.length);
  const body = req.method === "POST" ? await readBody(req) : {};
  const respond = (status, value) => {
    send(res, status, value, origin);
    return true;
  };
  if (!action) return respond(200, state);
  if (action === "/deploy") {
    const publishSite = body.kind !== "infrastructure";
    let env = state.environments.find((item) =>
      body.environmentId
        ? item.id === body.environmentId
        : !body.connectionId || item.connection.id === body.connectionId,
    );
    if (body.environmentId && !env)
      return respond(404, { message: "Ambiente não encontrado." });
    if (!env) {
      const connection =
        state.connections.find(
          (c) => c.id === body.connectionId && c.verifiedAt,
        ) ?? state.connections.find((c) => c.verifiedAt);
      if (!connection)
        return respond(409, {
          message: "Conecte uma conta AWS para fazer o deploy.",
        });
      env = {
        id: randomUUID(),
        name: "principal",
        connection,
        hasResources: false,
        needsReview: false,
        runs: [],
      };
      state.environments.push(env);
    }
    if (
      env.runs.some((r) =>
        [
          "PLANNING",
          "APPLYING",
          "AWAITING_APPROVAL",
          "RECOVERY_REQUIRED",
        ].includes(r.status),
      )
    )
      return respond(409, { message: "Já existe um deploy em andamento." });
    const run = {
      id: randomUUID(),
      operation: "DEPLOY",
      status: "PLANNING",
      phase: "plan",
      planHash: "a".repeat(64),
      changes: [
        {
          address: "aws_s3_bucket.app",
          actions: [env.hasResources ? "update" : "create"],
          attributes: ["bucket", "tags"],
        },
      ],
      logs: [
        publishSite
          ? "Demonstração: compilando o frontend, sem acessar a AWS."
          : "Demonstração: preparando o plano Terraform, sem acessar a AWS.",
      ],
      errorCode: null,
      createdAt: new Date().toISOString(),
      approvedAt: null,
      planExpiresAt: null,
      siteUrl: null,
      autoDeployBy: body.reviewPlan ? null : "demo",
    };
    env.runs.unshift(run);
    if (body.reviewPlan) {
      if (publishSite) run.publishSite = true;
      setTimeout(() => {
        run.status = "AWAITING_APPROVAL";
        run.planExpiresAt = new Date(Date.now() + 900000).toISOString();
        run.logs.push("Plano salvo. Aguardando aprovação.");
      }, 3000).unref();
      return respond(201, { id: run.id, environmentId: env.id });
    }
    setTimeout(() => {
      run.status = "APPLYING";
      run.phase = "apply";
      run.approvedAt = new Date().toISOString();
      run.logs.push(
        publishSite
          ? "Demonstração: publicando o site no S3 e atualizando o CloudFront."
          : "Demonstração: aplicando o plano Terraform.",
      );
    }, 3000).unref();
    setTimeout(() => {
      run.status = "SUCCEEDED";
      if (publishSite) run.siteUrl = "https://demo.cloudfront.net/";
      run.logs.push(
        publishSite
          ? "Demonstração: site publicado. Esta URL é ilustrativa."
          : "Demonstração: implantação de infraestrutura concluída.",
      );
      env.hasResources = true;
    }, 9000).unref();
    return respond(201, { id: run.id, environmentId: env.id });
  }
  if (action === "/console/start") {
    const id = randomUUID();
    consoleAuthorizations.set(id, {
      projectId: project.id,
      status: "PENDING",
      connectionId: body.connectionId,
    });
    return respond(200, {
      id,
      authorizationUrl:
        "https://us-east-1.signin.aws.amazon.com/v1/authorize?demo=true",
      expiresAt: new Date(Date.now() + 600000).toISOString(),
      demoCode: "DEMO-CONSOLE",
    });
  }
  if (action.startsWith("/console/")) {
    const id = action.split("/")[2],
      auth = consoleAuthorizations.get(id);
    if (!auth || auth.projectId !== project.id)
      return respond(404, { message: "Login não encontrado." });
    if (action.endsWith("/cancel")) {
      auth.status = "CANCELLED";
      return respond(200, { cancelled: true });
    }
    if (action.endsWith("/exchange")) {
      if (body.code !== "DEMO-CONSOLE")
        return respond(400, {
          message: "Use o código DEMO-CONSOLE na demonstração.",
        });
      auth.status = "GRANTED";
      return respond(200, {
        accountId: "123456789012",
        identityArn: "arn:aws:iam::123456789012:user/Demo",
        expiresAt: new Date(Date.now() + 900000).toISOString(),
      });
    }
    if (auth.status !== "GRANTED")
      return respond(409, { message: "Conclua o login primeiro." });
    if (action.endsWith("/policies"))
      return respond(200, {
        policies:
          body.scope === "AWS"
            ? [
                {
                  arn: "arn:aws:iam::aws:policy/PowerUserAccess",
                  name: "PowerUserAccess",
                },
              ]
            : [
                {
                  arn: "arn:aws:iam::123456789012:policy/InfraIDeployment",
                  name: "InfraIDeployment",
                },
              ],
        marker: null,
      });
    if (action.endsWith("/connect")) {
      if (!body.confirmDelegation)
        return respond(400, { message: "Confirme a delegação." });
      if (
        body.executionPolicyArn ===
          "arn:aws:iam::aws:policy/AdministratorAccess" &&
        body.confirmAdministratorAccess !== true
      )
        return respond(400, { message: "Confirme o acesso administrativo." });
      let connection = state.connections.find(
        (c) => c.id === auth.connectionId,
      );
      if (!connection) {
        connection = { id, accountId: "123456789012", region: body.region };
        state.connections.push(connection);
      }
      Object.assign(connection, {
        authMode: "OIDC",
        onboardingMethod: "CONSOLE",
        oidcIssuer: "https://demo.example.test/v1/deployments/oidc",
        executionPolicyArn: body.executionPolicyArn,
        verifiedAt: new Date().toISOString(),
      });
      auth.status = "CONNECTED";
      return respond(200, { id: connection.id, verified: true });
    }
  }
  if (action === "/sso/start") {
    const id = randomUUID();
    ssoAuthorizations.set(id, {
      projectId: project.id,
      status: "PENDING",
      startUrl: body.startUrl,
      ssoRegion: body.region,
      reconnectId: body.reconnectId,
    });
    return respond(200, {
      id,
      verificationUrl: "https://device.sso.us-east-1.amazonaws.com/",
      userCode: "DEMO-SSO",
      intervalSeconds: 1,
      expiresAt: new Date(Date.now() + 600000).toISOString(),
    });
  }
  if (action.startsWith("/sso/")) {
    const id = action.split("/")[2],
      auth = ssoAuthorizations.get(id);
    if (!auth || auth.projectId !== project.id)
      return respond(404, { message: "Login SSO não encontrado." });
    if (action.endsWith("/demo-authorize")) {
      auth.status = "GRANTED";
      return respond(200, { authorized: true });
    }
    if (action.endsWith("/poll"))
      return respond(200, { status: auth.status, intervalSeconds: 1 });
    if (action.endsWith("/cancel")) {
      auth.status = "CANCELLED";
      return respond(200, { cancelled: true });
    }
    if (auth.status !== "GRANTED")
      return respond(409, {
        message: "Autorize o login de demonstração primeiro.",
      });
    if (action.endsWith("/accounts"))
      return respond(200, {
        accounts: [
          { id: "123456789012", name: "Sandbox demonstração" },
          { id: "999999999999", name: "Produção demonstração" },
        ],
        nextToken: null,
      });
    if (action.endsWith("/roles"))
      return respond(200, {
        roles: ["Developer", "Administrator"],
        nextToken: null,
      });
    if (action.endsWith("/connect")) {
      if (!body.confirmStateBucket)
        return respond(400, { message: "Confirme a preparação do estado." });
      let connection = state.connections.find(
        (item) => item.id === auth.reconnectId,
      );
      if (!connection) {
        connection = { id, accountId: body.accountId, region: body.region };
        state.connections.push(connection);
      }
      Object.assign(connection, {
        authMode: "SSO",
        ssoRoleName: body.roleName,
        ssoSession: {
          status: "CONNECTED",
          startUrl: auth.startUrl,
          region: auth.ssoRegion,
        },
        verifiedAt: new Date().toISOString(),
        oidcIssuer: null,
      });
      auth.status = "CONNECTED";
      return respond(200, { id: connection.id, verified: true });
    }
  }
  if (action === "/connections") {
    const connection = {
      id: randomUUID(),
      oidcIssuer: "https://demo.example.test/v1/deployments/oidc",
      accountId: body.accountId,
      region: body.region,
      verifiedAt: null,
    };
    state.connections.push(connection);
    return respond(201, {
      connection,
      template: {
        Description: "DEMONSTRAÇÃO LOCAL — nenhuma autorização AWS é criada.",
        Resources: {},
      },
    });
  }
  if (/^\/connections\/[^/]+\/template$/.test(action))
    return respond(200, {
      Description: "DEMONSTRAÇÃO LOCAL — nenhuma autorização AWS é criada.",
      Resources: {},
    });
  if (/^\/connections\/[^/]+\/verify$/.test(action)) {
    const connection = state.connections.find(
      (item) => item.id === action.split("/")[2],
    );
    if (connection) connection.verifiedAt = new Date().toISOString();
    return respond(200, { verified: true });
  }
  if (action === "/environments") {
    const connection = state.connections.find(
      (item) => item.id === body.connectionId && item.verifiedAt,
    );
    if (!connection)
      return respond(409, { message: "Selecione uma conexão verificada." });
    const env = {
      id: randomUUID(),
      name: body.name,
      connection,
      hasResources: false,
      needsReview: false,
      runs: [],
    };
    state.environments.push(env);
    return respond(201, env);
  }
  if (/^\/environments\/[^/]+\/plan$/.test(action)) {
    const env = state.environments.find(
      (item) => item.id === action.split("/")[2],
    );
    if (!env) return respond(404, { message: "Ambiente não encontrado." });
    if (env.runs.some((run) => run.status === "AWAITING_APPROVAL"))
      return respond(409, { message: "Revise o plano pendente." });
    const run = {
      id: randomUUID(),
      operation: body.operation,
      status: "AWAITING_APPROVAL",
      planHash: "a".repeat(64),
      changes: [
        {
          address: "aws_s3_bucket.app",
          actions: [
            body.operation === "DESTROY"
              ? "delete"
              : env.hasResources
                ? "update"
                : "create",
          ],
        },
      ],
      logs: [
        "Demonstração: plano simulado, sem chamadas à AWS.",
        "Plano salvo. Aguardando aprovação.",
      ],
      errorCode: null,
      createdAt: new Date().toISOString(),
      approvedAt: null,
      planExpiresAt: new Date(Date.now() + 900000).toISOString(),
    };
    env.runs.unshift(run);
    return respond(201, { id: run.id });
  }
  const runId = action.split("/")[2];
  const env = state.environments.find((item) =>
    item.runs.some((run) => run.id === runId),
  );
  const run = env?.runs.find((item) => item.id === runId);
  if (!run) return respond(404, { message: "Execução não encontrada." });
  if (req.method === "GET" && action.endsWith("/plan-log")) {
    const symbols = { create: "+", update: "~", delete: "-" };
    const labels = {
      create: "created",
      update: "updated in-place",
      delete: "destroyed",
    };
    const count = { create: 0, update: 0, delete: 0 };
    const changes = (run.changes ?? []).map(({ address, actions }) => {
      const action = actions[0];
      count[action]++;
      const [type, name] = address.split(".");
      return `  # ${address} will be ${labels[action]}\n  ${symbols[action]} resource "${type}" "${name}" {\n      ${symbols[action]} bucket = "infrai-demo"\n    }`;
    });
    return respond(200, {
      text:
        run.status === "PLANNING"
          ? null
          : `Terraform will perform the following actions:\n\n${changes.join("\n\n")}\n\nPlan: ${count.create} to add, ${count.update} to change, ${count.delete} to destroy.\n`,
    });
  }
  if (action.endsWith("/approve")) {
    if (
      run.status !== "AWAITING_APPROVAL" ||
      body.environmentName !== env.name ||
      body.planHash !== run.planHash ||
      (run.operation === "DESTROY" && !body.acknowledgeDataLoss)
    )
      return respond(409, { message: "Revise a confirmação do plano." });
    run.status = "SUCCEEDED";
    run.phase = "apply";
    run.approvedAt = new Date().toISOString();
    if (run.publishSite) run.siteUrl = "https://demo.cloudfront.net/";
    run.logs.push("Demonstração: execução simulada concluída.");
    env.hasResources = run.operation !== "DESTROY";
  }
  if (action.endsWith("/cancel")) run.status = "CANCELLED";
  return respond(200, { id: run.id });
}
