import { DeploymentsScreen } from "../../../../components/deployments/deployments-screen";

export const metadata = { title: "Deploys na AWS" };
export default async function DeploymentsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <DeploymentsScreen projectId={id} />;
}
