import { createHash } from "node:crypto";
import type { ArtifactFile } from "./aws-template.js";

const integrationTypes = {
  aws_apigatewayv2_integration: {
    api: "aws_apigatewayv2_api",
    id: "api_id",
    kind: "integration_type",
    uri: "integration_uri",
    credentials: "credentials_arn",
  },
  aws_api_gateway_integration: {
    api: "aws_api_gateway_rest_api",
    id: "rest_api_id",
    kind: "type",
    uri: "uri",
    credentials: "credentials",
  },
};

export type GatewayPermissionResource = {
  type: string;
  name: string;
  attributes: Map<string, string>;
};

const addressPattern = "[a-z_][a-z0-9_]*\\.[\\w-]+(?:\\[\\d+\\])?";

function reference(value: string | undefined, attributes: string) {
  return value
    ?.replace(/^"\$\{\s*(.*?)\s*\}"$/, "$1")
    .match(new RegExp(`^(${addressPattern})\\.(?:${attributes})$`))?.[1];
}

export function missingGatewayLambdaPermissions(
  files: ArtifactFile[],
  resources: GatewayPermissionResource[],
): ArtifactFile | undefined {
  const declared = new Map(
    resources.map(({ type, name, attributes }) => [
      `${type}.${name}`,
      attributes,
    ]),
  );
  const permissions = resources.filter(
    ({ type, attributes }) =>
      type === "aws_lambda_permission" &&
      attributes.get("principal") === '"apigateway.amazonaws.com"' &&
      /^(?:"lambda:InvokeFunction"|"lambda:\*")$/.test(
        attributes.get("action") ?? "",
      ) &&
      attributes.get("count") !== "0",
  );
  const blocks = new Map<string, string>();
  for (const { type, attributes } of resources) {
    if (!(
      type === "aws_apigatewayv2_integration" ||
      type === "aws_api_gateway_integration"
    ))
      continue;
    const integration = integrationTypes[type];
    const credentials = attributes.get(integration.credentials);
    const count = attributes.get("count");
    if (
      attributes.get(integration.kind) !== '"AWS_PROXY"' ||
      (credentials && credentials !== "null") ||
      attributes.has("for_each") ||
      (count !== undefined && !/^[1-9]\d*$/.test(count))
    )
      continue;
    const api = reference(attributes.get(integration.id), "id");
    const lambda = reference(attributes.get(integration.uri), "invoke_arn|arn");
    if (
      !api?.startsWith(`${integration.api}.`) ||
      !lambda?.startsWith("aws_lambda_function.") ||
      !declared.has(api.split("[")[0]!) ||
      !declared.has(lambda.split("[")[0]!)
    )
      continue;
    if (
      permissions.some(({ attributes: permission }) => {
        const providedFunction = permission.get("function_name");
        const declaredFunction = !lambda.includes("[")
          ? declared.get(lambda)?.get("function_name")
          : undefined;
        if (
          (reference(providedFunction, "function_name|arn|id") !== lambda &&
            (!declaredFunction || providedFunction !== declaredFunction)) ||
          (permission.get("qualifier") &&
            permission.get("qualifier") !== "null")
        )
          return false;
        const source = permission.get("source_arn");
        const existingApi = source?.match(
          new RegExp(
            `^"\\$\\{(${addressPattern})\\.execution_arn\\}(?:/[^"\\r\\n]*)?"$`,
          ),
        )?.[1];
        const isApi =
          existingApi?.startsWith("aws_apigatewayv2_api.") ||
          existingApi?.startsWith("aws_api_gateway_rest_api.");
        return !isApi || existingApi === api;
      })
    )
      continue;
    const id = createHash("sha256")
      .update(`${api}:${lambda}`)
      .digest("hex")
      .slice(0, 16);
    const name = `infrai_gateway_${id}`;
    if (declared.has(`aws_lambda_permission.${name}`)) continue;
    blocks.set(
      name,
      `resource "aws_lambda_permission" "${name}" {
  statement_id  = "AllowInfrAIApiGateway${id}"
  action        = "lambda:InvokeFunction"
  function_name = ${lambda}.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "\${${api}.execution_arn}/*"
}`,
    );
  }
  if (!blocks.size) return undefined;
  const content =
    [...blocks]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([, block]) => block)
      .join("\n\n") + "\n";
  const pathBase = "infra/terraform/infrai_gateway_permissions";
  const existingPaths = new Set(files.map(({ path }) => path));
  let path = `${pathBase}.tf`;
  for (let suffix = 2; existingPaths.has(path); suffix++)
    path = `${pathBase}_${suffix}.tf`;
  return { path, content };
}
