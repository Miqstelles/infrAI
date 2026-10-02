import { RepositoryPicker } from "../../../../components/code/repository-picker";

export const metadata = { title: "Importar repositório" };

type CodePageProps = Readonly<{
  searchParams: Promise<{
    github?: string | string[];
    account?: string | string[];
  }>;
}>;

export default async function CodePage({ searchParams }: CodePageProps) {
  const query = await searchParams;
  const github = Array.isArray(query.github) ? query.github[0] : query.github;
  const account = Array.isArray(query.account)
    ? query.account[0]
    : query.account;
  return (
    <RepositoryPicker
      callback={{
        connected: github === "connected",
        ...(account ? { account } : {}),
      }}
    />
  );
}
