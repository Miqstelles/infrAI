import { redirect } from "next/navigation";

/** The consultant now lives in the approval screen. */
export default async function ConsultantPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  redirect(`/projetos/${id}`);
}
