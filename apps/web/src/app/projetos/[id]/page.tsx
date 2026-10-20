import { redirect } from "next/navigation";
export const metadata = { title: "Conversa do projeto" };
export default async function ProjectPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ corrigir?: string | string[] }>;
}) {
  const { id } = await params;
  const { corrigir } = await searchParams;
  const query = new URLSearchParams({ projeto: id });
  if (typeof corrigir === "string") query.set("corrigir", corrigir);
  redirect(`/?${query}`);
}
