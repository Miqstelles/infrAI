import { ApprovalScreen } from "../../../components/approval/approval-screen";

export const metadata = { title: "Proposta de infraestrutura" };

export default async function ProjectPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ corrigir?: string | string[] }>;
}) {
  const { id } = await params;
  const { corrigir } = await searchParams;
  return (
    <ApprovalScreen
      key={id}
      projectId={id}
      correctionCode={typeof corrigir === "string" ? corrigir : undefined}
    />
  );
}
