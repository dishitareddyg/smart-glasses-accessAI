import { useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import { LivePanel } from "../components/LivePanel";
import { useAppData } from "../lib/appdata";
import type { AdminUser } from "../types";
import { ApiError, adminUsers } from "../lib/api";
import { useAuth } from "../lib/auth";
import { useDashboard } from "../lib/dashboard";

function UserRow({
  user,
  selected,
  online,
  onSelect,
}: {
  user: AdminUser;
  selected: boolean;
  online: boolean;
  onSelect: () => void;
}) {
  const { t } = useAppData();
  const typeLabel = t(`ui.phone.user_type_${user.user_type}`);

  return (
    <button
      type="button"
      className={`user-row${selected ? " active" : ""}`}
      onClick={onSelect}
    >
      <span className={`online-dot${online ? " on" : ""}`} />
      <span className="user-row-text">
        <span className="user-row-name">{user.name}</span>
        <span className="user-row-sub">
          {typeLabel} · {user.device_id}
        </span>
      </span>
      <span className={`user-row-state${online ? " on" : ""}`}>
        {online ? t("ui.dashboard.online") : t("ui.dashboard.offline")}
      </span>
    </button>
  );
}

export function AdminView() {
  const { session, getAdminToken, signOut } = useAuth();
  const { t } = useAppData();
  const { live } = useDashboard();

  const [users, setUsers] = useState<AdminUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);

    void (async () => {
      const token = await getAdminToken();
      if (!active) return;
      if (!token) {
        setLoading(false);
        setError(t("ui.dashboard.sign_in_failed"));
        return;
      }

      try {
        const result = await adminUsers(token);
        if (!active) return;
        setUsers(result.users);
        setLoading(false);
      } catch (cause) {
        if (!active) return;
        setLoading(false);
        setError(
          cause instanceof ApiError && cause.status === 401
            ? t("ui.dashboard.sign_in_failed")
            : t("ui.common.error"),
        );
      }
    })();

    return () => {
      active = false;
    };
  }, [getAdminToken, attempt, t]);

  const selectedUser = users.find((user) => user.id === selectedId) ?? null;

  if (session?.kind !== "admin") {
    return <Navigate to="/user" replace />;
  }

  const isOnline = (userId: string): boolean => {
    const status = live[userId]?.status;
    return Boolean(status?.pi_connected || status?.phone_connected);
  };

  return (
    <div className="admin-workspace">
      <aside className="admin-list card">
        <header className="card-head">
          <h2>{t("ui.dashboard.users")}</h2>
          <button
            type="button"
            className="btn ghost small"
            onClick={() => setAttempt((value) => value + 1)}
          >
            {t("ui.common.retry")}
          </button>
        </header>

        {loading ? (
          <div className="admin-block">
            <span className="spinner" />
            <span>{t("ui.common.loading")}</span>
          </div>
        ) : error ? (
          <div className="admin-block admin-error">
            <span>{error}</span>
            <button
              type="button"
              className="btn ghost small"
              onClick={() => void signOut()}
            >
              {t("ui.dashboard.logout")}
            </button>
          </div>
        ) : users.length === 0 ? (
          <div className="admin-block">
            <span>{t("ui.dashboard.no_users")}</span>
          </div>
        ) : (
          <div className="user-list">
            {users.map((user) => (
              <UserRow
                key={user.id}
                user={user}
                selected={user.id === selectedId}
                online={isOnline(user.id)}
                onSelect={() => setSelectedId(user.id)}
              />
            ))}
          </div>
        )}
      </aside>

      <div className="admin-detail">
        {selectedUser ? (
          <>
            <div className="admin-detail-head">
              <button
                type="button"
                className="btn ghost small"
                onClick={() => setSelectedId(null)}
              >
                ← {t("ui.common.back")}
              </button>
              <h2>{selectedUser.name}</h2>
            </div>
            <LivePanel userId={selectedUser.id} />
          </>
        ) : (
          <div className="card empty-state">
            <span className="empty-icon" aria-hidden="true">
              ⌖
            </span>
            <p>{t("ui.dashboard.select_user")}</p>
          </div>
        )}
      </div>
    </div>
  );
}
