"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Check, Eye, EyeOff, LoaderCircle } from "lucide-react";
import {
  getSupabaseBrowserClient,
  isOAuthProviderEnabled,
} from "../../infrastructure/auth/supabase-browser";
import { CloudMark, Logo, Wordmark } from "../brand/logo";
import { GitHubIcon } from "../brand/github-icon";
import { ThemeToggle } from "../ui/theme-toggle";
import { useAuth } from "./auth-provider";
import styles from "./auth.module.css";

type Mode = "signup" | "login" | "recovery";

const ACCOUNT_HINT_KEY = "infrai:has-account";

const COPY = {
  signup: {
    title: "Criar conta",
    subtitle: "Grátis para projetos pessoais e acadêmicos.",
    github: "Cadastrar com GitHub",
    submit: "Criar conta",
    switchQuestion: "Já tem conta?",
    switchLink: "Entrar",
  },
  login: {
    title: "Entrar",
    subtitle: "Acesse suas recomendações e repositórios.",
    github: "Continuar com GitHub",
    submit: "Entrar",
    switchQuestion: "Novo por aqui?",
    switchLink: "Criar conta",
  },
  recovery: {
    title: "Definir nova senha",
    subtitle: "Escolha uma senha nova para continuar.",
    github: "",
    submit: "Salvar senha",
    switchQuestion: "Lembrou a senha?",
    switchLink: "Entrar",
  },
} as const;

const STEPS = [
  {
    title: "Conte sobre o produto",
    text: "Uma ideia em texto ou um repositório do GitHub.",
  },
  {
    title: "Revise a proposta",
    text: "Arquitetura, recursos e decisões técnicas para revisar.",
  },
  {
    title: "Aprove e receba o Terraform",
    text: "Validado, pronto para baixar ou abrir pull request.",
  },
];

function translateAuthError(message: string): string {
  const text = message.toLowerCase();
  if (text.includes("invalid login credentials"))
    return "E-mail ou senha incorretos. Confira os dados e tente de novo.";
  if (text.includes("email not confirmed"))
    return "Confirme seu e-mail antes de entrar. O link está na mensagem que enviamos no cadastro.";
  if (text.includes("already registered") || text.includes("already exists"))
    return "Já existe uma conta com este e-mail. Entre com a sua senha.";
  if (text.includes("password should be") || text.includes("weak password"))
    return "A senha precisa ter pelo menos 8 caracteres.";
  if (text.includes("rate limit") || text.includes("security purposes"))
    return "Muitas tentativas seguidas. Aguarde um minuto e tente de novo.";
  if (text.includes("same password") || text.includes("different from the old"))
    return "A nova senha precisa ser diferente da anterior.";
  if (text.includes("auth session missing") || text.includes("expired"))
    return "O link de redefinição expirou ou já foi usado. Peça um novo em “Esqueci a senha”.";
  if (text.includes("failed to fetch") || text.includes("network"))
    return "Não conseguimos falar com o serviço de login. Verifique a conexão e tente de novo.";
  return message;
}

export function AuthScreen({
  nextPath,
  initialMode,
}: {
  nextPath: string;
  initialMode?: Mode | undefined;
}) {
  const router = useRouter();
  const { status } = useAuth();
  const [mode, setMode] = useState<Mode>(initialMode ?? "signup");
  const recovering = useRef(initialMode === "recovery");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [githubEnabled, setGithubEnabled] = useState<boolean | null>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const copy = COPY[mode];
  const configured = status !== "unconfigured";

  // Runs before the Supabase client parses the URL, so the recovery hash is intact.
  useEffect(() => {
    if (window.location.hash.includes("type=recovery")) {
      recovering.current = true;
      setMode("recovery");
    } else if (!initialMode) {
      try {
        if (localStorage.getItem(ACCOUNT_HINT_KEY)) setMode("login");
      } catch {
        // Storage unavailable: keep the default.
      }
    }
    const supabase = getSupabaseBrowserClient();
    const subscription = supabase?.auth.onAuthStateChange((event) => {
      if (event === "PASSWORD_RECOVERY") {
        recovering.current = true;
        setMode("recovery");
      }
    });
    void isOAuthProviderEnabled("github").then(setGithubEnabled);
    return () => subscription?.data.subscription.unsubscribe();
  }, [initialMode]);

  useEffect(() => {
    if (status === "signed-in" && !recovering.current) {
      router.replace(nextPath);
    }
  }, [nextPath, router, status]);

  function rememberAccount() {
    try {
      localStorage.setItem(ACCOUNT_HINT_KEY, "1");
    } catch {
      // Not critical.
    }
  }

  function switchMode() {
    if (mode === "recovery" && status === "signed-in") {
      // Leaving the recovery form while signed in continues to the app.
      recovering.current = false;
      router.replace(nextPath);
      return;
    }
    setMode((current) => (current === "login" ? "signup" : "login"));
    recovering.current = false;
    setError("");
    setMessage("");
  }

  async function handleGitHub() {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;
    setError("");
    setLoading(true);
    const { error: oauthError } = await supabase.auth.signInWithOAuth({
      provider: "github",
      options: {
        redirectTo: `${window.location.origin}/login?next=${encodeURIComponent(nextPath)}`,
      },
    });
    if (oauthError) {
      setError(translateAuthError(oauthError.message));
      setLoading(false);
      return;
    }
    rememberAccount();
  }

  async function handleForgotPassword() {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;
    setError("");
    setMessage("");
    if (!email.trim()) {
      setError("Informe o seu e-mail para receber o link de redefinição.");
      emailRef.current?.focus();
      return;
    }
    setLoading(true);
    const { error: resetError } = await supabase.auth.resetPasswordForEmail(
      email.trim(),
      { redirectTo: `${window.location.origin}/login?modo=nova-senha` },
    );
    setLoading(false);
    if (resetError) {
      setError(translateAuthError(resetError.message));
      return;
    }
    setMessage(
      `Se houver uma conta para ${email.trim()}, você vai receber um link para definir uma nova senha.`,
    );
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const supabase = getSupabaseBrowserClient();
    if (!supabase || loading) return;
    setError("");
    setMessage("");

    if (mode !== "recovery" && !/^\S+@\S+\.\S+$/.test(email.trim())) {
      setError("Informe um e-mail válido.");
      emailRef.current?.focus();
      return;
    }
    if (mode === "signup" && !name.trim()) {
      setError("Informe o seu nome.");
      return;
    }
    if (mode === "login" && !password) {
      setError("Informe a sua senha.");
      return;
    }
    if (mode !== "login" && password.length < 8) {
      setError("A senha precisa ter pelo menos 8 caracteres.");
      return;
    }
    if (mode === "signup" && !acceptedTerms) {
      setError(
        "Para criar a conta, aceite os Termos de uso e a Política de privacidade.",
      );
      return;
    }

    setLoading(true);

    if (mode === "recovery") {
      const { error: updateError } = await supabase.auth.updateUser({
        password,
      });
      setLoading(false);
      if (updateError) {
        setError(translateAuthError(updateError.message));
        return;
      }
      recovering.current = false;
      rememberAccount();
      router.replace(nextPath);
      return;
    }

    const result =
      mode === "login"
        ? await supabase.auth.signInWithPassword({
            email: email.trim(),
            password,
          })
        : await supabase.auth.signUp({
            email: email.trim(),
            password,
            options: {
              data: { full_name: name.trim() },
              emailRedirectTo: `${window.location.origin}/login?next=${encodeURIComponent(nextPath)}`,
            },
          });

    if (result.error) {
      setError(translateAuthError(result.error.message));
      setLoading(false);
      return;
    }
    rememberAccount();
    if (result.data.session) {
      router.replace(nextPath);
      return;
    }
    setLoading(false);
    setMessage(
      "Conta criada. Abra o e-mail de confirmação que enviamos para concluir o acesso.",
    );
  }

  const githubDisabled = loading || !configured || githubEnabled === false;

  return (
    <main className={styles.page}>
      <section className={styles.panel} aria-labelledby="auth-panel-title">
        <CloudMark size={520} className={styles.panelCloud} />
        <Logo
          markSize={30}
          textSize={21}
          tone="inverse"
          className={styles.panelBrand}
        />
        <div className={styles.panelBody}>
          <h2 id="auth-panel-title" className={styles.panelTitle}>
            Três passos até a sua infraestrutura.
          </h2>
          <ol className={styles.steps}>
            {STEPS.map((step, index) => (
              <li key={step.title} className={styles.step}>
                <span className={styles.stepNumber}>{index + 1}</span>
                <span className={styles.stepText}>
                  <strong>{step.title}</strong>
                  <span>{step.text}</span>
                </span>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className={styles.formColumn}>
        <div className={styles.topbar}>
          <span className={styles.mobileBrand}>
            <CloudMark size={26} />
            <Wordmark size={19} />
          </span>
          <span className={styles.switch}>
            {copy.switchQuestion}{" "}
            <button type="button" onClick={switchMode}>
              {copy.switchLink}
            </button>
          </span>
          <ThemeToggle />
        </div>

        <div className={styles.center}>
          <form className={styles.form} onSubmit={handleSubmit} noValidate>
            <div className={styles.heading}>
              <h1>{copy.title}</h1>
              <p>{copy.subtitle}</p>
            </div>

            {!configured ? (
              <p className="notice notice-error" role="alert">
                O login não está configurado neste ambiente. Defina
                NEXT_PUBLIC_SUPABASE_URL e NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
                e reinicie o frontend.
              </p>
            ) : null}

            {mode !== "recovery" ? (
              <>
                <button
                  type="button"
                  className={`btn btn-dark ${styles.github}`}
                  onClick={() => void handleGitHub()}
                  disabled={githubDisabled}
                  title={
                    githubEnabled === false
                      ? "O login com GitHub ainda não foi habilitado neste ambiente."
                      : undefined
                  }
                >
                  <GitHubIcon size={18} />
                  {copy.github}
                </button>
                {githubEnabled === false ? (
                  <p className={styles.hint}>
                    O login com GitHub ainda não foi habilitado neste ambiente.
                    Use e-mail e senha.
                  </p>
                ) : null}
                <div className={styles.divider}>ou preencha</div>
              </>
            ) : null}

            {mode === "signup" ? (
              <label className={styles.field}>
                <span className={styles.label}>Nome</span>
                <input
                  className="field-input"
                  placeholder="Seu nome"
                  autoComplete="name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                />
              </label>
            ) : null}

            {mode !== "recovery" ? (
              <label className={styles.field}>
                <span className={styles.label}>E-mail</span>
                <input
                  ref={emailRef}
                  className="field-input"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  placeholder="voce@email.com"
                  required
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                />
              </label>
            ) : null}

            <div className={styles.field}>
              <span className={styles.label}>
                <label htmlFor="auth-password">
                  {mode === "recovery" ? "Nova senha" : "Senha"}
                </label>
                {mode === "login" ? (
                  <button
                    type="button"
                    className={styles.forgot}
                    onClick={() => void handleForgotPassword()}
                    disabled={loading}
                  >
                    Esqueci a senha
                  </button>
                ) : null}
              </span>
              <span className={styles.passwordField}>
                <input
                  id="auth-password"
                  className="field-input"
                  type={showPassword ? "text" : "password"}
                  autoComplete={
                    mode === "login" ? "current-password" : "new-password"
                  }
                  placeholder="Mínimo de 8 caracteres"
                  required
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                />
                <button
                  type="button"
                  className={styles.reveal}
                  onClick={() => setShowPassword((value) => !value)}
                  aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"}
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </span>
            </div>

            {mode === "signup" ? (
              <label className={styles.terms}>
                <span className="checkbox">
                  <input
                    type="checkbox"
                    checked={acceptedTerms}
                    onChange={(event) => setAcceptedTerms(event.target.checked)}
                  />
                  <span>
                    <Check size={12} strokeWidth={3} aria-hidden="true" />
                  </span>
                </span>
                <span>
                  Li e aceito os <em>Termos de uso</em> e a{" "}
                  <em>Política de privacidade</em>
                </span>
              </label>
            ) : null}

            {error ? (
              <p className="notice notice-error" role="alert">
                {error}
              </p>
            ) : null}
            {message ? (
              <p className="notice notice-success" role="status">
                {message}
              </p>
            ) : null}

            <button
              type="submit"
              className={`btn btn-primary ${styles.submit}`}
              disabled={loading || !configured}
            >
              {loading ? (
                <LoaderCircle size={18} className="spin" aria-hidden="true" />
              ) : null}
              {copy.submit}
            </button>
          </form>
        </div>
      </section>
    </main>
  );
}
