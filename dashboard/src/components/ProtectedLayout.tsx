import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { AppShell } from "../components/AppShell";
import { BootScreen } from "../components/Boot";
import { SosModal } from "../components/SosModal";

export function ProtectedLayout() {
  const { session, ready } = useAuth();
  const location = useLocation();

  if (!ready) return <BootScreen />;

  if (!session) {
    return (
      <Navigate
        to="/login"
        replace
        state={{ from: `${location.pathname}${location.search}` }}
      />
    );
  }

  return (
    <>
      <AppShell>
        <Outlet />
      </AppShell>
      <SosModal />
    </>
  );
}
