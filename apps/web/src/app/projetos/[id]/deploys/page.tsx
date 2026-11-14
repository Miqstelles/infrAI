import { DeploymentsScreen } from "../../../../components/deployments/deployments-screen";

export const metadata = { title: "Publicar site" };
export default async function DeploymentsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <DeploymentsScreen projectId={id} />;
}
