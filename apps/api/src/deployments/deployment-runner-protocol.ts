import { z } from "zod";

export const runnerInputFailureSchema = z.strictObject({
  type: z.literal("deployment.runner_input_failed"),
  code: z.enum([
    "RUNNER_INPUT_INVALID",
    "RUNNER_MANIFEST_UNAVAILABLE",
    "PLAN_MISMATCH",
  ]),
  field: z
    .enum(["manifest", "credentials", "snapshot", "url"])
    .default("manifest"),
});

export class RunnerInputError extends Error {
  constructor(
    readonly code: z.infer<typeof runnerInputFailureSchema>["code"],
    readonly field: z.infer<
      typeof runnerInputFailureSchema
    >["field"] = "manifest",
  ) {
    super(code);
    this.name = "RunnerInputError";
  }
}

export function runnerInputMessage(error: RunnerInputError) {
  if (error.code === "RUNNER_MANIFEST_UNAVAILABLE")
    return "O executor não conseguiu baixar os dados da execução. Verifique o acesso ao bucket de estado e inicie outro deploy.";
  if (error.code === "PLAN_MISMATCH")
    return "O pacote da execução não corresponde ao snapshot autorizado. Gere outro deploy antes de continuar.";
  return "O executor recusou os dados de entrada antes de iniciar o build ou o Terraform. A falha foi registrada nos logs do deployment worker.";
}
