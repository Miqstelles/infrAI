import { BadRequestException, Injectable } from "@nestjs/common";
import { createVirtual } from "create-better-t-stack";
import {
  scaffoldFilesSchema,
  scaffoldHash,
  type ScaffoldFile,
  type ScaffoldStack,
} from "./codebase.contracts.js";

@Injectable()
export class ScaffoldGenerator {
  async generate(projectName: string, stack: ScaffoldStack) {
    const result = await createVirtual({
      projectName,
      ...stack,
      frontend: [stack.frontend],
      api: "orpc",
      packageManager: "pnpm",
      addons: [],
      examples: [],
      payments: "none",
      dbSetup: "none",
      webDeploy: "none",
      serverDeploy: "none",
      git: false,
      install: false,
    });
    if (result.isErr())
      throw new BadRequestException({
        code: "STACK_INCOMPATIBLE",
        message: `Essa combinação não é suportada pelo Better-T-Stack: ${result.error.message}`,
      });
    const files: ScaffoldFile[] = [];
    const visit = (node: (typeof result.value.root.children)[number]) => {
      if (node.type === "directory") {
        node.children.forEach(visit);
        return;
      }
      // Runtime env files remain local. Publish only the generator's placeholders.
      const path = node.path.replace(/(^|\/)\.env$/, "$1.env.example");
      const content = path.endsWith(".env.example")
        ? node.content.replace(
            /^([A-Z0-9_]*(?:SECRET|API_KEY|ACCESS_TOKEN|PRIVATE_KEY|PASSWORD)[A-Z0-9_]*)=.*$/gm,
            "$1=",
          )
        : node.content;
      files.push({ path, content });
    };
    result.value.root.children.forEach(visit);
    const manifest = files.find((file) => file.path === "package.json");
    if (manifest) {
      const data = JSON.parse(manifest.content) as Record<string, unknown>;
      data.packageManager = "pnpm@10.29.3";
      manifest.content = `${JSON.stringify(data, null, 2)}\n`;
    }
    const readme = files.find((file) => file.path === "README.md");
    const envFiles = files.filter((file) => file.path.endsWith(".env.example"));
    if (readme)
      readme.content = `# Preparação do ambiente\n\nEsta é a base inicial gerada com Better-T-Stack. As funcionalidades do produto ainda precisam ser implementadas.\n\nAntes de instalar e iniciar, copie os exemplos abaixo e preencha as variáveis do ambiente:\n\n\`\`\`sh\n${envFiles.map((file) => `cp ${file.path} ${file.path.replace(/\.example$/, "")}`).join("\n")}\n\`\`\`\n\nAs chaves privadas foram removidas dos exemplos. Se usar Better Auth, gere um BETTER_AUTH_SECRET próprio com \`openssl rand -base64 32\` e preencha-o no arquivo .env da aplicação. Configure o banco e as URLs locais ou publicadas. Nunca versione os arquivos .env.\n\n---\n\n${readme.content}`;
    const validated = scaffoldFilesSchema.parse(files);
    return { files: validated, contentHash: scaffoldHash(validated) };
  }
}
