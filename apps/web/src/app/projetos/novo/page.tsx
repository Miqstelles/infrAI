import { redirect } from "next/navigation";

type NewProjectPageProps = Readonly<{
  searchParams: Promise<{
    github?: string | string[];
    account?: string | string[];
  }>;
}>;

/** Old entry point of the guided form; GitHub callbacks still land here. */
export default async function NewProjectPage({
  searchParams,
}: NewProjectPageProps) {
  const query = await searchParams;
  const github = Array.isArray(query.github) ? query.github[0] : query.github;
  const account = Array.isArray(query.account)
    ? query.account[0]
    : query.account;
  if (github === "connected" || github === "resume") {
    const params = new URLSearchParams({ github });
    if (account) params.set("account", account);
    redirect(`/projetos/novo/codigo?${params.toString()}`);
  }
  redirect("/");
}
