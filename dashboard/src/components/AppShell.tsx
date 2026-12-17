import type { ReactNode } from "react";
import { Link, NavLink } from "react-router-dom";
import { useAppData } from "../lib/appdata";
import { useAuth } from "../lib/auth";
import { useDashboard } from "../lib/dashboard";
import { LanguageSelect } from "./LanguageSelect";

export function AppShell({ children }: { children: ReactNode }) {
  const { session, signOut } = useAuth();
  const { t, lang } = useAppData();
  const { socket } = useDashboard();

  const isAdmin = session?.kind === "admin";
  const socketLabel =
    socket === "open"
      ? t("ui.phone.connected")
      : socket === "connecting"
        ? t("ui.dashboard.connecting")
        : t("ui.dashboard.reconnecting");

  return (
    <div className="shell" lang={lang}>
      <header className="header">
        <div className="header-inner">
          <Link to="/" className="brand">
            <span className="brand-mark" aria-hidden="true">
              <span className="brand-lens" />
              <span className="brand-lens right" />
            </span>
            <span className="brand-text">
              AccessAI
              <small>{t("ui.dashboard.live")}</small>
            </span>
          </Link>

          <nav className="nav">
            <NavLink to="/" end>
              {t("ui.dashboard.overview")}
            </NavLink>
            {isAdmin ? (
              <>
                <NavLink to="/admin" end>{t("ui.dashboard.users")}</NavLink>
                <NavLink to="/admin/map">{t("ui.dashboard.map_editor")}</NavLink>
                <NavLink to="/admin/review">
                  {t("ui.dashboard.map_review")}
                </NavLink>
              </>
            ) : (
              <NavLink to="/user">{t("ui.dashboard.live")}</NavLink>
            )}
          </nav>

          <div className="header-right">
            <span className={`socket-pill ${socket}`}>
              <span className="dot" />
              {socketLabel}
            </span>
            <LanguageSelect compact />
            <span className={`role-pill ${isAdmin ? "admin" : "user"}`}>
              {isAdmin
                ? t("ui.dashboard.admin")
                : t("ui.dashboard.user_mode")}
            </span>
            <button
              type="button"
              className="btn ghost small"
              onClick={() => void signOut()}
            >
              {t("ui.dashboard.logout")}
            </button>
          </div>
        </div>
      </header>

      <main className="page">{children}</main>

      <footer className="footer">
        <span className="brand-mark tiny" aria-hidden="true">
          <span className="brand-lens" />
          <span className="brand-lens right" />
        </span>
        AccessAI
      </footer>
    </div>
  );
}
