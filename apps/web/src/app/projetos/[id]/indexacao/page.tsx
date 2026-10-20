import { redirect } from "next/navigation";
export const metadata = { title: "Leitura do repositório no chat" };
export default async function IndexingPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  redirect(`/?${new URLSearchParams({ projeto: id })}`);
}
