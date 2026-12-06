import { Navigate } from "react-router-dom";
import { LivePanel } from "../components/LivePanel";
import { useAuth } from "../lib/auth";

export function UserView() {
  const { session } = useAuth();

  if (!session) return null;
  if (session.kind === "admin") return <Navigate to="/admin" replace />;

  return <LivePanel userId={session.userId} />;
}
