import { CodebaseScreen } from "../../../../components/codebase/codebase-screen";
export const metadata = { title: "Criar codebase" };
export default async function CodebasePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <CodebaseScreen key={id} projectId={id} />;
}
