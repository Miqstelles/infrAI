import { AppShell } from "../../../../components/app-shell";
import { AgentConsultant } from "../../../../components/agent-consultant";

export const metadata = { title: "Consultor de infraestrutura" };
export default async function ConsultantPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return (
    <AppShell>
      <AgentConsultant key={id} projectId={id} />
    </AppShell>
  );
}
