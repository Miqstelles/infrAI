import { runFromUrl } from "./deployments/deployment-runner.js";

// Intentionally bootstraps neither Nest, the database nor the LLM/queue runtime.
runFromUrl(process.env.INFRAI_INPUT_URL ?? "")
  .then((success) => {
    process.exitCode = success ? 0 : 1;
  })
  .catch(() => {
    process.stderr.write(
      "infrAI runner: execution failed; consult the environment state.\n",
    );
    process.exitCode = 1;
  });
