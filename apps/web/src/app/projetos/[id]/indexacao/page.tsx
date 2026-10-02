import { IndexingScreen } from "../../../../components/code/indexing-screen";

export const metadata = { title: "Indexando repositório" };

export default async function IndexingPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  return <IndexingScreen key={id} projectId={id} />;
}
