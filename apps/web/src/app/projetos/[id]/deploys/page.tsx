import { DeploymentsScreen } from "../../../../components/deployments/deployments-screen";

export const metadata = { title: "Deploys na AWS" };
export default async function DeploymentsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ pacote?: string | string[] }>;
}) {
  const [{ id }, { pacote }] = await Promise.all([params, searchParams]);
  return (
    <DeploymentsScreen
      projectId={id}
      requestedArtifactId={typeof pacote === "string" ? pacote : undefined}
    />
  );
}
