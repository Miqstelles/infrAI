import ts from "typescript";
import { strToU8 } from "fflate";
import { InvalidLambdaArtifact } from "./lambda-artifacts.js";
import { siteBuildConfiguration, safeSitePath } from "./site-assets.js";

const outputDirectory = ".infrai-lambda";
const shell = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;

function adaptHono(source: string, path: string) {
  const node = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
  const server = node.statements.find(
    (s) =>
      ts.isImportDeclaration(s) &&
      ts.isStringLiteral(s.moduleSpecifier) &&
      s.moduleSpecifier.text === "@hono/node-server" &&
      s.importClause?.namedBindings?.getText(node).replace(/\s/g, "") ===
        "{serve}",
  );
  const serve = node.statements.find(
    (s) =>
      ts.isExpressionStatement(s) &&
      ts.isCallExpression(s.expression) &&
      s.expression.expression.getText(node) === "serve",
  );
  if (
    !server ||
    !serve ||
    !ts.isExpressionStatement(serve) ||
    !ts.isCallExpression(serve.expression)
  )
    return undefined;
  const options = serve.expression.arguments[0];
  if (!options || !ts.isObjectLiteralExpression(options)) return undefined;
  const fetch = options.properties.find(
    (p) => p.name?.getText(node) === "fetch",
  );
  if (
    !fetch ||
    !ts.isPropertyAssignment(fetch) ||
    !ts.isPropertyAccessExpression(fetch.initializer) ||
    fetch.initializer.name.text !== "fetch" ||
    !ts.isIdentifier(fetch.initializer.expression)
  )
    return undefined;
  const app = fetch.initializer.expression.text;
  let adapted = source;
  for (const statement of [server, serve].sort(
    (a, b) => b.getStart(node) - a.getStart(node),
  )) {
    adapted =
      adapted.slice(0, statement.getStart(node)) + adapted.slice(statement.end);
  }
  // The generated Hono scaffold reads only CORS_ORIGIN through its local env loader.
  // Lambda provides runtime env vars directly and has no local .env file.
  const envImport = /import\s*\{\s*ENV\s*\}\s*from\s*["']\.\/env\.server["'];?/;
  if (
    envImport.test(adapted) &&
    (adapted.match(/\bENV\b/g)?.length ?? 0) ===
      (adapted.match(/\bENV\.CORS_ORIGIN\b/g)?.length ?? 0) + 1
  ) {
    adapted = adapted
      .replace(envImport, "")
      .replaceAll(/\bENV\.CORS_ORIGIN\b/g, '(process.env.CORS_ORIGIN ?? "")');
  }
  return `${adapted}\nimport { handle as infraiLambdaHandle } from "hono/aws-lambda";\nexport const handler = infraiLambdaHandle(${app});\n`;
}

export function lambdaBuildConfiguration(
  files: Record<string, Uint8Array>,
  handlers: string[],
) {
  const modules = [
    ...new Set(
      handlers.map((handler) => handler.slice(0, handler.lastIndexOf("."))),
    ),
  ];
  const roots = Object.keys(files).filter(
    (p) =>
      p === "package.json" || /^(?:apps\/[^/]+|[^/]+)\/package\.json$/.test(p),
  );
  const matches = roots.flatMap((manifest) => {
    const prefix =
      manifest === "package.json"
        ? ""
        : manifest.slice(0, -"package.json".length);
    const entries = modules.map((module) => {
      for (const directory of ["", "src/"]) {
        for (const ext of ["ts", "mts", "js", "mjs"]) {
          const entry = `${directory}${module}.${ext}`;
          const bytes = files[prefix + entry];
          if (!bytes) continue;
          const source = Buffer.from(bytes).toString("utf8");
          const names = handlers
            .filter((h) => h.startsWith(`${module}.`))
            .map((h) => h.slice(module.length + 1));
          const adapted =
            names.length === 1 &&
            names[0] === "handler" &&
            !/\bexport\s+(?:(?:async\s+)?function|const|let|var)\s+handler\b/.test(
              source,
            )
              ? adaptHono(source, entry)
              : undefined;
          if (adapted || /\bexport\b/.test(source))
            return { entry, module, names, adapted };
        }
      }
      return undefined;
    });
    return entries.every((entry) => entry !== undefined)
      ? [{ prefix, entries }]
      : [];
  });
  if (
    matches.length !== 1 ||
    !modules.length ||
    modules.some((module) => !safeSitePath(module))
  )
    throw new InvalidLambdaArtifact(
      "O código do projeto precisa ter uma única aplicação Node.js com os handlers declarados no Terraform.",
    );
  const { prefix, entries } = matches[0]!;
  const commands = [
    `rm -rf ${outputDirectory} && mkdir ${outputDirectory}`,
    'npm install --prefix "$CODEBUILD_SRC_DIR/.infrai-tools" --no-audit --no-fund esbuild@0.28.2',
  ];
  for (const { entry, module, names, adapted } of entries) {
    if (adapted) files[prefix + entry] = strToU8(adapted);
    const output = `${outputDirectory}/${module}.mjs`;
    commands.push(
      `"$CODEBUILD_SRC_DIR/.infrai-tools/node_modules/.bin/esbuild" ${shell(`./${entry}`)} --bundle --platform=node --target=node22 --format=esm --outfile=${shell(output)} --metafile=.infrai-lambda-build.json`,
      `node -e 'const [output,...names]=process.argv.slice(1);const exports=require("./.infrai-lambda-build.json").outputs[output]?.exports??[];if(names.some(name=>!exports.includes(name)))throw Error("Lambda handler export is missing")' ${shell(output)} ${names.map(shell).join(" ")}`,
    );
  }
  return {
    ...siteBuildConfiguration(
      files,
      {
        rootDirectory: prefix.slice(0, -1) || ".",
        buildCommand: commands.join(" && "),
        outputDirectory,
      },
      "lambda",
    ),
    entry: `${entries[0]!.module}.mjs`,
  };
}
