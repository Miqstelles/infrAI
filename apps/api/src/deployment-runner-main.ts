import { runFromUrl } from "./deployments/deployment-runner.js";
import { RunnerInputError } from "./deployments/deployment-runner-protocol.js";
import { errorFields, logEvent } from "./observability/logging.js";

// Intentionally bootstraps neither Nest, the database nor the LLM/queue runtime.
runFromUrl(process.env.INFRAI_INPUT_URL ?? "")
  .then((success) => {
    process.exitCode = success ? 0 : 1;
  })
  .catch((error: unknown) => {
    logEvent("error", "deployment.runner_failed", {
      ...errorFields(error),
      ...(error instanceof RunnerInputError
        ? { code: error.code, field: error.field, stage: "INPUT" }
        : { stage: "EXECUTION" }),
    });
    if (
      error instanceof RunnerInputError &&
      process.send &&
      process.connected
    ) {
      process.send(
        {
          type: "deployment.runner_input_failed",
          code: error.code,
          field: error.field,
        },
        () => {
          if (process.connected) process.disconnect();
        },
      );
    }
    process.exitCode = 1;
  });
