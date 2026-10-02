import { AuthScreen } from "../../components/auth/auth-screen";

export const metadata = { title: "Entrar" };

type LoginPageProps = Readonly<{
  searchParams: Promise<{
    next?: string | string[];
    modo?: string | string[];
  }>;
}>;

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function sanitizeNextPath(value: string | undefined): string {
  if (!value?.startsWith("/") || value.startsWith("//")) return "/";
  if (value.startsWith("/login")) return "/";
  return value;
}

const MODES = {
  cadastro: "signup",
  entrar: "login",
  "nova-senha": "recovery",
} as const;

export default async function LoginPage({ searchParams }: LoginPageProps) {
  const query = await searchParams;
  const mode = first(query.modo);
  const initialMode =
    mode && mode in MODES ? MODES[mode as keyof typeof MODES] : undefined;

  return (
    <AuthScreen
      nextPath={sanitizeNextPath(first(query.next))}
      initialMode={initialMode}
    />
  );
}
