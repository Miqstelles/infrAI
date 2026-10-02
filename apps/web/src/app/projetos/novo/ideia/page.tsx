import { IdeaFlow } from "../../../../components/idea/idea-flow";

export const metadata = { title: "Nova ideia" };

type IdeaPageProps = Readonly<{
  searchParams: Promise<{ modo?: string | string[] }>;
}>;

export default async function IdeaPage({ searchParams }: IdeaPageProps) {
  const query = await searchParams;
  const mode = Array.isArray(query.modo) ? query.modo[0] : query.modo;
  return <IdeaFlow startWithAi={mode === "ia"} />;
}
