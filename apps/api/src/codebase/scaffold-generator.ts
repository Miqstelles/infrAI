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
      api: stack.backend === "none" ? "none" : "orpc",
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
    const faviconReplacements = new Map<string, string>();
    const visit = (node: (typeof result.value.root.children)[number]) => {
      if (node.type === "directory") {
        node.children.forEach(visit);
        return;
      }
      // Runtime env files remain local. Publish only the generator's placeholders.
      // Binary favicons are placeholders in the virtual API; publish valid SVGs.
      if (node.content === "[Binary file]") {
        if (!/favicon\.(?:ico|png)$/.test(node.path))
          throw new BadRequestException(
            "O template contém um recurso que não pôde ser gerado. Escolha outra stack.",
          );
        const originalName = node.path.split("/").pop()!;
        const filename = stack.frontend === "next" ? "icon.svg" : "favicon.svg";
        faviconReplacements.set(originalName, filename);
        files.push({
          path: node.path.replace(/favicon\.(?:ico|png)$/, filename),
          content:
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="6" fill="#2a1d1a"/><path d="m13 9-7 7 7 7m6-14 7 7-7 7" fill="none" stroke="#f7f3f0" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>\n',
        });
        return;
      }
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
    for (const file of files)
      for (const [previous, filename] of faviconReplacements) {
        file.content = file.content.replaceAll(previous, filename);
        if (file.content.includes(filename))
          file.content = file.content
            .replaceAll('type="image/x-icon"', 'type="image/svg+xml"')
            .replaceAll('type="image/png"', 'type="image/svg+xml"');
      }
    const manifest = files.find((file) => file.path === "package.json");
    if (manifest) {
      const data = JSON.parse(manifest.content) as Record<string, unknown>;
      data.packageManager = "pnpm@10.29.3";
      manifest.content = `${JSON.stringify(data, null, 2)}\n`;
    }
    const readme = files.find((file) => file.path === "README.md");
    const envFiles = files.filter((file) => file.path.endsWith(".env.example"));
    if (readme)
      readme.content = `# Preparação do ambiente\n\nEsta é a base inicial gerada com Better-T-Stack. As funcionalidades do produto ainda precisam ser implementadas.\n\nAntes de instalar e iniciar, copie os exemplos abaixo e preencha as variáveis do ambiente:\n\n\`\`\`sh\n${envFiles.map((file) => `cp ${file.path} ${file.path.replace(/\.example$/, "")}`).join("\n")}\n\`\`\`\n\nAs chaves privadas foram removidas dos exemplos.${stack.auth === "better-auth" ? " Gere um BETTER_AUTH_SECRET próprio com `openssl rand -base64 32` e preencha-o no arquivo .env da aplicação." : ""}${stack.database !== "none" ? " Configure o banco." : ""} Configure as URLs locais ou publicadas. Nunca versione os arquivos .env.\n\n---\n\n${readme.content}`;
    const validated = scaffoldFilesSchema.parse(files);
    return { files: validated, contentHash: scaffoldHash(validated) };
  }
}
