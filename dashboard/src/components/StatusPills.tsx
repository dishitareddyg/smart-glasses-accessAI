import { useAppData } from "../lib/appdata";
import type { UserLive } from "../lib/dashboard";
import type { Language } from "../types";

function Pill({ ok, label }: { ok: boolean | undefined; label: string }) {
  return (
    <span className={`status-pill ${ok ? "ok" : "bad"}`}>
      <span className="dot" />
      {label}
    </span>
  );
}

export function StatusPills({
  live,
  language,
}: {
  live: UserLive | undefined;
  language: Language;
}) {
  const { tf } = useAppData();
  const status = live?.status;

  return (
    <div className="status-pills">
      <Pill ok={status?.pi_connected} label={tf(language, "ui.dashboard.glasses")} />
      <Pill ok={status?.phone_connected} label={tf(language, "ui.dashboard.phone")} />
      <Pill
        ok={status?.session_active}
        label={
          status?.session_active
            ? tf(language, "ui.dashboard.session_active")
            : tf(language, "ui.dashboard.session_inactive")
        }
      />
    </div>
  );
}
