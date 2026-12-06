import { useState, type FormEvent } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import { BootScreen } from "../components/Boot";
import { QrPanel } from "../components/QrPanel";
import { LanguageSelect } from "../components/LanguageSelect";
import { useAppData } from "../lib/appdata";
import { useAuth } from "../lib/auth";
import { usePairing } from "../lib/usePairing";

function AdminLogin({ onDone }: { onDone: () => void }) {
  const { signInAdmin, adminConfigured } = useAuth();
  const { t } = useAppData();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!adminConfigured || busy) return;
    setBusy(true);
    setError(null);
    try {
      await signInAdmin(email.trim(), password);
      onDone();
    } catch {
      setError(t("ui.dashboard.sign_in_failed"));
    } finally {
      setBusy(false);
    }
  };

  if (!adminConfigured) {
    return <p className="form-error">{t("ui.dashboard.supabase_missing")}</p>;
  }

  return (
    <form className="login-form" onSubmit={submit}>
      <label className="field">
        <span>{t("ui.dashboard.email")}</span>
        <input
          type="email"
          autoComplete="username"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          required
        />
      </label>
      <label className="field">
        <span>{t("ui.dashboard.password")}</span>
        <input
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          required
        />
      </label>
      {error ? <p className="form-error">{error}</p> : null}
      <button type="submit" className="btn primary wide" disabled={busy}>
        {busy ? t("ui.dashboard.signing_in") : t("ui.dashboard.sign_in")}
      </button>
    </form>
  );
}

function UserLogin({ onDone }: { onDone: () => void }) {
  const { signInUser } = useAuth();
  const { t, config } = useAppData();

  const { data, error, busy, paired, create } = usePairing({
    autoStart: true,
    onPaired: (userId, token) => {
      signInUser(userId, token);
      onDone();
    },
  });

  return (
    <div className="login-user">
      <p className="login-hint">{t("ui.dashboard.user_login_hint")}</p>
      <QrPanel
        data={data}
        error={error}
        busy={busy}
        paired={paired}
        minutes={Math.ceil(config.pairing_ttl_s / 60)}
        onRetry={create}
        compact
      />
    </div>
  );
}

export function Login() {
  const { session, ready } = useAuth();
  const { t } = useAppData();
  const navigate = useNavigate();
  const location = useLocation();
  const [mode, setMode] = useState<"admin" | "user">("admin");

  const from =
    (location.state as { from?: string } | null)?.from ?? "/";

  if (!ready) return <BootScreen />;
  if (session) return <Navigate to={from} replace />;

  return (
    <div className="login-page">
      <div className="login-topbar">
        <LanguageSelect compact />
      </div>

      <div className="login-card">
        <div className="login-brand">
          <span className="brand-mark" aria-hidden="true">
            <span className="brand-lens" />
            <span className="brand-lens right" />
          </span>
          <div>
            <strong>AccessAI</strong>
            <span>{t("ui.dashboard.title")}</span>
          </div>
        </div>

        <div className="tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={mode === "admin"}
            className={`tab${mode === "admin" ? " active" : ""}`}
            onClick={() => setMode("admin")}
          >
            {t("ui.dashboard.admin")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "user"}
            className={`tab${mode === "user" ? " active" : ""}`}
            onClick={() => setMode("user")}
          >
            {t("ui.dashboard.user_mode")}
          </button>
        </div>

        {mode === "admin" ? (
          <AdminLogin onDone={() => navigate(from, { replace: true })} />
        ) : (
          <UserLogin onDone={() => navigate(from, { replace: true })} />
        )}
      </div>
    </div>
  );
}
