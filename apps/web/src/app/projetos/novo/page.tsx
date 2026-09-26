import { AppShell } from "../../../components/app-shell";
import { NewProjectWizard } from "../../../components/new-project-wizard";

export const metadata = { title: "Novo projeto" };

type NewProjectPageProps = Readonly<{
  searchParams: Promise<{
    github?: string | string[];
    account?: string | string[];
  }>;
}>;

export default async function NewProjectPage({
  searchParams,
}: NewProjectPageProps) {
  const query = await searchParams;
  const github = Array.isArray(query.github) ? query.github[0] : query.github;
  const account = Array.isArray(query.account)
    ? query.account[0]
    : query.account;

  return (
    <AppShell>
      <NewProjectWizard
        resumeGitHub={github === "resume" || github === "connected"}
        githubCallback={{
          connected: github === "connected",
          ...(account ? { account } : {}),
        }}
      />
    </AppShell>
  );
}
