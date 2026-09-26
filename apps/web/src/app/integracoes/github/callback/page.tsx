import { GitHubPopupCallback } from "../../../../components/github-popup-callback";

export const metadata = { title: "GitHub conectado" };

type GitHubCallbackPageProps = Readonly<{
  searchParams: Promise<{
    account?: string | string[];
  }>;
}>;

export default async function GitHubCallbackPage({
  searchParams,
}: GitHubCallbackPageProps) {
  const query = await searchParams;
  const account = Array.isArray(query.account)
    ? query.account[0]
    : query.account;

  return <GitHubPopupCallback {...(account ? { account } : {})} />;
}
