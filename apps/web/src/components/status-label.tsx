import { CircleCheck, CircleDashed, CircleX, LoaderCircle } from "lucide-react";
import type { RecommendationStatus } from "../generated/prisma/enums.ts";

const statusConfig = {
  CONCLUIDA: {
    label: "Pronta para comparar",
    className: "status-completed",
    icon: CircleCheck,
  },
  PROCESSANDO: {
    label: "Analisando arquitetura",
    className: "status-processing",
    icon: LoaderCircle,
  },
  FALHOU: {
    label: "Precisa de atenção",
    className: "status-failed",
    icon: CircleX,
  },
  PENDENTE: {
    label: "Aguardando análise",
    className: "status-pending",
    icon: CircleDashed,
  },
} satisfies Record<
  RecommendationStatus,
  { label: string; className: string; icon: typeof CircleCheck }
>;

export function StatusLabel({ status }: { status: RecommendationStatus }) {
  const config = statusConfig[status];
  const Icon = config.icon;

  return (
    <span className={`status-label ${config.className}`}>
      <Icon size={15} strokeWidth={2} aria-hidden="true" />
      {config.label}
    </span>
  );
}
