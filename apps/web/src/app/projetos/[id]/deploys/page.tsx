import { DeploymentsScreen } from "../../../../components/deployments/deployments-screen";

export const metadata = { title: "Ambientes e deploys" };
export default async function DeploymentsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <DeploymentsScreen projectId={id} />;
}
