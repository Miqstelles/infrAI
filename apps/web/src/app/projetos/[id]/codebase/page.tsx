import { redirect } from "next/navigation";
export const metadata = { title: "Entrega no chat" };
export default async function CodebasePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ publication?: string | string[] }>;
}) {
  const { id } = await params;
  const { publication } = await searchParams;
  const query = new URLSearchParams({ projeto: id, entrega: "codebase" });
  if (typeof publication === "string") query.set("publication", publication);
  redirect(`/?${query}`);
}
