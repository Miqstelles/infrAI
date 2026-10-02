// `pnpm demo`: runs the web app against the in-memory demo server.
// No database, Supabase, GitHub App or AI key is needed. Data resets on restart.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { startDemoServer } from "./server.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const web = join(root, "apps", "web");
const next = join(web, "node_modules", ".bin", "next");
const webPort = Number(process.env.DEMO_WEB_PORT ?? 3000);
const apiPort = Number(process.env.DEMO_API_PORT ?? 3999);

if (!existsSync(next)) {
  console.error(
    "Dependências não encontradas. Rode `pnpm install` na raiz do repositório.",
  );
  process.exit(1);
}

try {
  await startDemoServer(apiPort);
} catch (error) {
  console.error(
    error?.code === "EADDRINUSE"
      ? `A porta ${apiPort} já está em uso. Feche o processo que a usa ou rode com DEMO_API_PORT=outra-porta.`
      : error,
  );
  process.exit(1);
}

const backend = `http://localhost:${apiPort}`;
const child = spawn(
  next,
  ["dev", web, "-H", "localhost", "-p", String(webPort)],
  {
    cwd: web,
    stdio: ["inherit", "pipe", "inherit"],
    env: {
      ...process.env,
      NEXT_TELEMETRY_DISABLED: "1",
      NEXT_PUBLIC_SUPABASE_URL: backend,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "demo",
      NEXT_PUBLIC_API_URL: backend,
    },
  },
);

let announced = false;
child.stdout.on("data", (chunk) => {
  process.stdout.write(chunk);
  if (!announced && /Ready in/.test(String(chunk))) {
    announced = true;
    console.log(
      [
        "",
        "  infrAI · modo demonstração",
        `  Abra http://localhost:${webPort}`,
        "  Entre com qualquer e-mail e senha, ou use “Continuar com GitHub”.",
        "  Os dados ficam só na memória e somem quando você encerrar.",
        "  Ctrl+C para encerrar.",
        "",
      ].join("\n"),
    );
  }
});

const stop = () => {
  child.kill("SIGINT");
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
child.on("exit", (code) => process.exit(code ?? 0));
