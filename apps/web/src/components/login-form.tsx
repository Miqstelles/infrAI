"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  Check,
  Eye,
  EyeOff,
  GitPullRequest,
  KeyRound,
  LoaderCircle,
  ShieldCheck,
} from "lucide-react";
import { getSupabaseBrowserClient } from "../infrastructure/auth/supabase-browser";

type AuthMode = "SIGN_IN" | "SIGN_UP";

type LoginFormProps = Readonly<{
  nextPath: string;
}>;

export function LoginForm({ nextPath }: LoginFormProps) {
  const router = useRouter();
  const [mode, setMode] = useState<AuthMode>("SIGN_IN");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [checkingSession, setCheckingSession] = useState(true);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) {
      setError(
        "O frontend não recebeu a configuração pública do Supabase. Reinicie o build depois de configurar as variáveis.",
      );
      setCheckingSession(false);
      return;
    }

    let active = true;
    void supabase.auth.getSession().then(({ data, error: sessionError }) => {
      if (!active) return;
      if (sessionError) setError(sessionError.message);
      if (data.session) {
        router.replace(nextPath);
        router.refresh();
        return;
      }
      setCheckingSession(false);
    });

    return () => {
      active = false;
    };
  }, [nextPath, router]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;

    setLoading(true);
    setError("");
    setMessage("");

    const result =
      mode === "SIGN_IN"
        ? await supabase.auth.signInWithPassword({ email, password })
        : await supabase.auth.signUp({
            email,
            password,
            options: {
              emailRedirectTo: `${window.location.origin}/login?next=${encodeURIComponent(nextPath)}`,
            },
          });

    if (result.error) {
      setError(result.error.message);
      setLoading(false);
      return;
    }

    if (result.data.session) {
      router.replace(nextPath);
      router.refresh();
      return;
    }

    setMessage(
      "Conta criada. Abra o e-mail de confirmação para concluir o acesso.",
    );
    setLoading(false);
  }

  function switchMode(nextMode: AuthMode) {
    setMode(nextMode);
    setError("");
    setMessage("");
  }

  return (
    <main className="login-page">
      <section className="login-story" aria-labelledby="login-story-title">
        <Link
          className="login-brand"
          href="/"
          aria-label="infrAI, página inicial"
        >
          <span className="brand-mark" aria-hidden="true">
            iA
          </span>
          <span>
            <strong>infrAI</strong>
            <small>infraestrutura que vira código</small>
          </span>
        </Link>

        <div className="login-story-copy">
          <p className="eyebrow">Workspace protegido</p>
          <h1 id="login-story-title">
            Sua base entra.
            <br />
            <em>O Terraform volta.</em>
          </h1>
          <p>
            Autorize somente os repositórios necessários. O infrAI analisa a
            base, recomenda a infraestrutura e entrega tudo em uma branch
            revisável.
          </p>
        </div>

        <div className="login-flow" aria-label="Fluxo seguro da integração">
          <div>
            <span>01</span>
            <ShieldCheck size={18} />
            <strong>Autentique</strong>
            <small>Sessão emitida pelo Supabase</small>
          </div>
          <i />
          <div>
            <span>02</span>
            <KeyRound size={18} />
            <strong>Autorize</strong>
            <small>GitHub App com acesso seletivo</small>
          </div>
          <i />
          <div>
            <span>03</span>
            <GitPullRequest size={18} />
            <strong>Revise</strong>
            <small>Entrega isolada em pull request</small>
          </div>
        </div>

        <p className="login-trust">
          <Check size={15} /> Nenhum commit direto na sua branch principal.
        </p>
      </section>

      <section className="login-access" aria-labelledby="login-title">
        <div className="login-access-inner">
          <header>
            <span className="login-index">Acesso / 01</span>
            <p className="eyebrow">Conta infrAI</p>
            <h2 id="login-title">
              {mode === "SIGN_IN"
                ? "Continue seu projeto."
                : "Crie seu workspace."}
            </h2>
            <p>
              {mode === "SIGN_IN"
                ? "Entre para conectar um repositório e retomar suas decisões."
                : "Use seu e-mail para começar. Você poderá conectar o GitHub em seguida."}
            </p>
          </header>

          <div
            className="login-tabs"
            role="tablist"
            aria-label="Tipo de acesso"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === "SIGN_IN"}
              data-active={mode === "SIGN_IN" || undefined}
              onClick={() => switchMode("SIGN_IN")}
            >
              Entrar
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "SIGN_UP"}
              data-active={mode === "SIGN_UP" || undefined}
              onClick={() => switchMode("SIGN_UP")}
            >
              Criar conta
            </button>
          </div>

          <form className="login-form" onSubmit={handleSubmit}>
            <label>
              <span>E-mail</span>
              <input
                autoComplete="email"
                inputMode="email"
                placeholder="voce@empresa.com"
                required
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </label>

            <label>
              <span>Senha</span>
              <span className="password-field">
                <input
                  autoComplete={
                    mode === "SIGN_IN" ? "current-password" : "new-password"
                  }
                  minLength={6}
                  placeholder="Mínimo de 6 caracteres"
                  required
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((current) => !current)}
                  aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"}
                >
                  {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </span>
            </label>

            {error ? (
              <p className="login-feedback" data-error role="alert">
                {error}
              </p>
            ) : null}
            {message ? (
              <p className="login-feedback" role="status">
                {message}
              </p>
            ) : null}

            <button
              className="login-submit"
              disabled={loading || checkingSession}
              type="submit"
            >
              {loading || checkingSession ? (
                <LoaderCircle className="spin" size={18} />
              ) : null}
              {checkingSession
                ? "Verificando sessão"
                : loading
                  ? "Processando"
                  : mode === "SIGN_IN"
                    ? "Entrar no workspace"
                    : "Criar meu workspace"}
              {!loading && !checkingSession ? <ArrowRight size={18} /> : null}
            </button>
          </form>

          <footer>
            <ShieldCheck size={16} />
            <p>
              <strong>Sessão segura.</strong> A senha é processada pelo Supabase
              Auth e não é armazenada pelo infrAI.
            </p>
          </footer>
        </div>
      </section>
    </main>
  );
}
