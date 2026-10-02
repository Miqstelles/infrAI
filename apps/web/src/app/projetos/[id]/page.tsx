import { ApprovalScreen } from "../../../components/approval/approval-screen";

export const metadata = { title: "Proposta de infraestrutura" };

export default async function ProjectPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <ApprovalScreen key={id} projectId={id} />;
}
