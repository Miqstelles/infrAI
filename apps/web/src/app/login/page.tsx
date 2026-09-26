import { LoginForm } from "../../components/login-form";

export const metadata = { title: "Entrar" };

type LoginPageProps = Readonly<{
  searchParams: Promise<{
    next?: string | string[];
  }>;
}>;

function sanitizeNextPath(value: string | undefined): string {
  if (!value?.startsWith("/") || value.startsWith("//")) return "/";
  return value;
}

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const query = await searchParams;
  const requestedNext = Array.isArray(query.next) ? query.next[0] : query.next;

  return <LoginForm nextPath={sanitizeNextPath(requestedNext)} />;
}
