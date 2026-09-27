import { BadRequestException } from "@nestjs/common";
import { createHash } from "node:crypto";

export const TEMPLATE_VERSION = "aws@2.0.0";
export type ArtifactFile = { path: string; content: string };
export const AWS_SERVICES = [
  "amazon-ec2",
  "amazon-rds-postgresql",
  "amazon-s3",
  "amazon-cloudwatch",
];
export function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

// Only serializes the controlled templates below, never arbitrary model output.
const nestedBlocks = new Set([
  "metadata_options",
  "root_block_device",
  "lifecycle",
  "rule",
  "apply_server_side_encryption_by_default",
  "versioning_configuration",
]);
function hclValue(value: unknown): string {
  if (typeof value === "string") {
    const reference = /^\$\{((?:var|aws_[a-z0-9_]+)\.[a-z0-9_.]+)\}$/.exec(
      value,
    );
    return reference ? reference[1]! : JSON.stringify(value);
  }
  if (value !== null && typeof value === "object" && !Array.isArray(value)) {
    return `{ ${Object.entries(value)
      .map(([key, item]) => `${key} = ${hclValue(item)}`)
      .join(", ")} }`;
  }
  return JSON.stringify(value);
}
function hclBody(values: object, indent = "  "): string {
  return Object.entries(values)
    .map(([key, value]) => {
      if (nestedBlocks.has(key)) {
        const blocks = Array.isArray(value) ? value : [value];
        return blocks
          .map(
            (block) =>
              `${indent}${key} {\n${hclBody(block, indent + "  ")}\n${indent}}`,
          )
          .join("\n");
      }
      return `${indent}${key} = ${hclValue(value)}`;
    })
    .join("\n");
}
export function awsTemplate(
  services: Array<{ slug: string; quantity: number }>,
  commitSha: string,
  unpriced = false,
): ArtifactFile[] {
  if (
    !services.length ||
    services.some((item) => !AWS_SERVICES.includes(item.slug)) ||
    new Set(services.map((item) => item.slug)).size !== services.length
  )
    throw new BadRequestException(
      "Esta versão gera EC2, RDS PostgreSQL, S3 e CloudWatch da AWS. Revise serviços não suportados ou duplicados no consultor.",
    );
  const variable: Record<string, object> = {
    aws_region: {
      type: "string",
      description:
        "Região AWS aprovada; valide disponibilidade e custos antes de aplicar.",
    },
    project_name: {
      type: "string",
      description: "Prefixo único com letras minúsculas, números e hífens.",
    },
  };
  const resource: Record<string, Record<string, object>> = {};
  const addVar = (name: string, description: string, type = "string") => {
    variable[name] = { type, description };
    return `\${var.${name}}`;
  };
  const add = (type: string, name: string, values: object) => {
    resource[type] ??= {};
    resource[type][name] = values;
  };
  for (const item of services) {
    if (item.slug === "amazon-ec2") {
      if (
        !Number.isInteger(item.quantity) ||
        item.quantity < 1 ||
        item.quantity > 10
      )
        throw new BadRequestException(
          "EC2 requer de 1 a 10 instâncias neste template.",
        );
      add("aws_instance", "app", {
        count: item.quantity,
        ami: addVar(
          "ami_id",
          "AMI aprovada para a região e arquitetura da aplicação.",
        ),
        instance_type: addVar(
          "instance_type",
          "Tipo da instância aprovado; valide capacidade e custos antes de aplicar.",
        ),
        subnet_id: addVar(
          "app_subnet_id",
          "Subnet existente; revise rotas e conectividade.",
        ),
        vpc_security_group_ids: addVar(
          "app_security_group_ids",
          "Security groups existentes com acesso mínimo necessário.",
          "list(string)",
        ),
        associate_public_ip_address: false,
        metadata_options: [{ http_tokens: "required" }],
        root_block_device: [{ encrypted: true }],
        tags: { Name: "${var.project_name}-app" },
      });
    }
    if (item.slug === "amazon-rds-postgresql") {
      if (item.quantity !== 1)
        throw new BadRequestException(
          "O template RDS suporta uma instância por arquitetura.",
        );
      add("aws_db_instance", "postgres", {
        identifier: "${var.project_name}-postgres",
        engine: "postgres",
        instance_class: addVar(
          "db_instance_class",
          "Classe RDS aprovada; valide capacidade e custos antes de aplicar.",
        ),
        allocated_storage: addVar(
          "db_storage_gb",
          "Armazenamento inicial em GB (revise custos).",
          "number",
        ),
        db_subnet_group_name: addVar(
          "db_subnet_group_name",
          "DB subnet group privado existente, em pelo menos duas zonas.",
        ),
        vpc_security_group_ids: addVar(
          "db_security_group_ids",
          "Security groups privados com acesso apenas da aplicação.",
          "list(string)",
        ),
        username: "infrai_admin",
        manage_master_user_password: true,
        storage_encrypted: true,
        publicly_accessible: false,
        backup_retention_period: 7,
        deletion_protection: true,
        skip_final_snapshot: false,
        final_snapshot_identifier: "${var.project_name}-final",
        lifecycle: { prevent_destroy: true },
      });
    }
    if (item.slug === "amazon-s3") {
      add("aws_s3_bucket", "files", {
        bucket: addVar("bucket_name", "Nome de bucket globalmente único."),
        force_destroy: false,
        lifecycle: { prevent_destroy: true },
      });
      add("aws_s3_bucket_public_access_block", "files", {
        bucket: "${aws_s3_bucket.files.id}",
        block_public_acls: true,
        block_public_policy: true,
        ignore_public_acls: true,
        restrict_public_buckets: true,
      });
      add("aws_s3_bucket_server_side_encryption_configuration", "files", {
        bucket: "${aws_s3_bucket.files.id}",
        rule: [
          {
            apply_server_side_encryption_by_default: [
              { sse_algorithm: "AES256" },
            ],
          },
        ],
      });
      add("aws_s3_bucket_versioning", "files", {
        bucket: "${aws_s3_bucket.files.id}",
        versioning_configuration: [{ status: "Enabled" }],
      });
    }
    if (item.slug === "amazon-cloudwatch")
      add("aws_cloudwatch_log_group", "app", {
        name: "/infrai/${var.project_name}",
        retention_in_days: 30,
      });
  }
  const resourceFiles: Record<string, string> = {};
  for (const [type, instances] of Object.entries(resource)) {
    const filename =
      type === "aws_instance"
        ? "ec2.tf"
        : type === "aws_db_instance"
          ? "rds.tf"
          : type.startsWith("aws_s3_")
            ? "s3.tf"
            : "cloudwatch.tf";
    for (const [name, values] of Object.entries(instances)) {
      resourceFiles[filename] =
        (resourceFiles[filename] ?? "") +
        `resource "${type}" "${name}" {\n${hclBody(values)}\n}\n\n`;
    }
  }
  const costNotice = unpriced
    ? "## Custo não estimado\n\nEsta arquitetura foi aprovada sem cotação. Não há total mensal calculado nem garantia de adequação ao orçamento. Estime os custos na região escolhida antes de qualquer provisionamento.\n\n"
    : "";
  const files = [
    {
      path: "infra/terraform/main.tf",
      content: `terraform {\n  required_version = ">= 1.14.0, < 2.0.0"\n  required_providers {\n    aws = {\n      source = "hashicorp/aws"\n      version = "~> 6.0"\n    }\n  }\n}\n\nprovider "aws" {\n  region = var.aws_region\n}\n`,
    },
    {
      path: "infra/terraform/variables.tf",
      content: Object.entries(variable)
        .map(([name, value]) => {
          const { type, description } = value as {
            type: string;
            description: string;
          };
          return `variable "${name}" {\n  type = ${type}\n  description = ${JSON.stringify(description)}\n}\n`;
        })
        .join("\n"),
    },
    ...Object.entries(resourceFiles).map(([name, content]) => ({
      path: `infra/terraform/${name}`,
      content: content.trimEnd() + "\n",
    })),
    {
      path: "infra/terraform/.gitignore",
      content:
        ".terraform/\n*.tfstate\n*.tfstate.*\n*.tfplan\n*.tfvars\n*.tfvars.json\ncrash.log\n",
    },
    {
      path: "infra/terraform/README.md",
      content: `# Infraestrutura AWS — revisão obrigatória\n\nTemplate ${TEMPLATE_VERSION}. Código inspecionado no commit ${commitSha}.\n\nEste PR não faz deploy, não aplica Terraform e não altera a aplicação. A arquitetura foi escolhida no consultor; os recursos foram gerados por templates controlados.\n\n## Antes de usar\n\n- Preencha as variáveis abaixo com valores da sua conta e da cotação revisada; não há credenciais no artefato.\n- Rede, subnets, security groups e deploy da aplicação não são criados por este template. Revise IAM, conectividade, TLS, backups e alta disponibilidade. EC2 não ganha IP público.\n- Proteja o state em backend remoto criptografado com controle de acesso antes de qualquer apply. Não commite tfvars, state, planos ou segredos.\n- S3 e CloudWatch não incluem volume de tráfego/ingestão predefinido. Secrets Manager, backups, discos e rede podem gerar custos adicionais. O Terraform não garante o total estimado do catálogo.\n- Para banco já existente, planeje import/migração; este código cria recursos novos e não transfere dados.\n\n## Variáveis obrigatórias\n\n${Object.entries(
        variable,
      )
        .map(
          ([name, value]) =>
            `- \`${name}\`: ${(value as { description: string }).description}`,
        )
        .join(
          "\n",
        )}\n\n## Validação manual\n\nExecute terraform init -backend=false e terraform validate após baixar o PR. Configure o backend seguro e revise terraform plan separadamente, com autorização da sua equipe. Nenhum apply automático foi incluído.\n`,
    },
  ];
  const readme = files.find((file) => file.path.endsWith("README.md"))!;
  readme.content = readme.content
    .replace(
      "## Antes de usar",
      "## Arquivos Terraform (HCL)\n\n`main.tf` configura o provider; `variables.tf` declara os parâmetros. Os recursos aprovados ficam em `ec2.tf`, `rds.tf`, `s3.tf` e/ou `cloudwatch.tf`. Todos fazem parte do mesmo módulo. Arquivos de serviços não selecionados não são gerados.\n\n## Antes de usar",
    )
    .replace(
      "Execute terraform init",
      "Execute terraform fmt -check, terraform init",
    )
    .replace("## Antes de usar", `${costNotice}## Antes de usar`)
    .replace(
      "da sua conta e da cotação revisada",
      "da sua conta e da arquitetura aprovada; confira a cotação quando disponível",
    );
  return files;
}
