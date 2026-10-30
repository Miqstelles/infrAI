import { randomUUID } from "node:crypto";

// Only called by the localhost demo server; never imports AWS clients.
const states = new Map();
const ssoAuthorizations = new Map();
export async function handleDemoDeployments({
  req,
  res,
  path,
  project,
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
  const action = path.slice(prefix.length);
  const body = req.method === "POST" ? await readBody(req) : {};
  const respond = (status, value) => {
    send(res, status, value, origin);
    return true;
  };
  if (!action) return respond(200, state);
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
  if (action.endsWith("/approve")) {
    if (
      run.status !== "AWAITING_APPROVAL" ||
      body.environmentName !== env.name ||
      body.planHash !== run.planHash ||
      (run.operation === "DESTROY" && !body.acknowledgeDataLoss)
    )
      return respond(409, { message: "Revise a confirmação do plano." });
    run.status = "SUCCEEDED";
    run.approvedAt = new Date().toISOString();
    run.logs.push("Demonstração: execução simulada concluída.");
    env.hasResources = run.operation !== "DESTROY";
  }
  if (action.endsWith("/cancel")) run.status = "CANCELLED";
  return respond(200, { id: run.id });
}
