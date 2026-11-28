import Link from "next/link";
import { Rocket } from "lucide-react";

export function DeployLink({
  projectId,
  artifactId,
}: {
  projectId: string;
  artifactId: string;
}) {
  return (
    <Link
      href={{
        pathname: `/projetos/${projectId}/deploys`,
        query: { pacote: artifactId },
      }}
      className="btn btn-secondary"
    >
      <Rocket size={16} aria-hidden="true" />
      Fazer deploy
    </Link>
  );
}
