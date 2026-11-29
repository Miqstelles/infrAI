import { strToU8 } from "fflate";
import { SiteError } from "./site-assets.js";

export function containerBuildConfiguration(files: Record<string, Uint8Array>) {
  if (!files.Dockerfile) {
    let pkg: { scripts?: Record<string, string> };
    try {
      pkg = JSON.parse(
        Buffer.from(files["package.json"] ?? []).toString("utf8"),
      );
    } catch {
      throw new SiteError(
        "CONTAINER_BUILD_FAILED",
        "O repositório precisa de Dockerfile ou de um projeto Node.js com package.json e package-lock.json na raiz.",
      );
    }
    if (
      !files["package-lock.json"] ||
      !pkg?.scripts?.build ||
      !pkg.scripts.start
    )
      throw new SiteError(
        "CONTAINER_BUILD_FAILED",
        "Para gerar o Dockerfile, o projeto Node.js precisa de package-lock.json e dos scripts build e start.",
      );
    files.Dockerfile = strToU8(`FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build --chown=node:node /app /app
USER node
CMD ["npm", "start"]
`);
  }
  // Recognize a standalone Nest controller's parameterless GET when there is
  // exactly one such path and no custom prefix or auth guard in the app.
  const main = Buffer.from(files["src/main.ts"] ?? []).toString("utf8");
  const controllers = Object.keys(files).filter((file) =>
    /^src\/[^/]+\.controller\.ts$/.test(file),
  );
  const controller =
    controllers.length === 1
      ? Buffer.from(files[controllers[0]!]!).toString("utf8")
      : "";
  const route = controller.match(
    /@Controller\(["']([a-z0-9][a-z0-9/-]*)["']\)/i,
  )?.[1];
  const healthPath =
    route &&
    main.includes("NestFactory.create(AppModule)") &&
    /@Get\(\)/.test(controller) &&
    !/setGlobalPrefix|useGlobalGuards/.test(main) &&
    !/@UseGuards/.test(controller)
      ? `/${route}`
      : undefined;
  return {
    rootDirectory: ".",
    outputDirectory: ".infrai-output",
    installCommand: "true",
    buildCommand: "true",
    ...(healthPath ? { healthPath } : {}),
  };
}
