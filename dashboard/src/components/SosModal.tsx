import { useEffect, useId, useState } from "react";
import { startAlarm, stopAlarm } from "../lib/alarm";
import { useAppData } from "../lib/appdata";
import { useDashboard } from "../lib/dashboard";
import { formatCoord, formatTime, osmUrl } from "../lib/format";

export function SosModal() {
  const { sos, acknowledge, socket, live } = useDashboard();
  const { tf, lang } = useAppData();
  const titleId = useId();
  const [muted, setMuted] = useState(false);

  const current = sos[0] ?? null;
  const sosId = current?.sos_id ?? null;
  const userLanguage =
    (current && live[current.user_id]?.status?.language) || lang;

  useEffect(() => {
    if (sosId && !muted) {
      startAlarm();
    } else {
      stopAlarm();
    }
    return () => {
      stopAlarm();
    };
  }, [sosId, muted]);

  useEffect(() => {
    if (!sosId) {
      setMuted(false);
      return;
    }
    // A new SOS starts unmuted even if the previous one was muted.
    setMuted(false);
  }, [sosId]);

  if (!current) return null;

  const hasLocation =
    typeof current.lat === "number" && typeof current.lon === "number";

  const source =
    current.source === "fall"
      ? tf(userLanguage, "ui.dashboard.source_fall")
      : tf(userLanguage, "ui.dashboard.source_button");

  return (
    <div
      className="sos-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      lang={userLanguage}
    >
      <div className="sos-modal">
        <div className="sos-pulse" aria-hidden="true" />
        <div className="sos-heading">
          <span className="sos-badge">SOS</span>
          <div>
            <h2 id={titleId}>{tf(userLanguage, "ui.dashboard.sos_alert")}</h2>
            {sos.length > 1 ? (
              <span className="sos-count">
                {tf(userLanguage, "ui.dashboard.sos_count", {
                  current: 1,
                  total: sos.length,
                })}
              </span>
            ) : null}
          </div>
        </div>

        <dl className="sos-grid">
          <div>
            <dt>{tf(userLanguage, "ui.dashboard.user")}</dt>
            <dd>{current.name || current.user_id}</dd>
          </div>
          <div>
            <dt>{tf(userLanguage, "ui.dashboard.emergency_contact")}</dt>
            <dd>{current.emergency_contact || "—"}</dd>
          </div>
          <div>
            <dt>{tf(userLanguage, "ui.dashboard.source")}</dt>
            <dd>{source}</dd>
          </div>
          <div>
            <dt>{tf(userLanguage, "ui.dashboard.time")}</dt>
            <dd>{formatTime(current.ts)}</dd>
          </div>
          <div>
            <dt>{tf(userLanguage, "ui.dashboard.floor")}</dt>
            <dd>
              {typeof current.floor === "number" ? current.floor : "—"}
            </dd>
          </div>
          <div>
            <dt>{tf(userLanguage, "ui.dashboard.room")}</dt>
            <dd>{current.room || "—"}</dd>
          </div>
          <div className="sos-location">
            <dt>{tf(userLanguage, "ui.dashboard.location")}</dt>
            <dd>
              {hasLocation ? (
                <a
                  href={osmUrl(current.lat as number, current.lon as number)}
                  target="_blank"
                  rel="noreferrer"
                >
                  {formatCoord(current.lat)}, {formatCoord(current.lon)}
                </a>
              ) : (
                tf(userLanguage, "ui.dashboard.no_location")
              )}
            </dd>
          </div>
        </dl>

        <div className="sos-actions">
          <button
            type="button"
            className="btn primary"
            disabled={socket !== "open"}
            onClick={() => acknowledge(current.sos_id)}
          >
            {tf(userLanguage, "ui.dashboard.acknowledge")}
          </button>
          <button
            type="button"
            className="btn ghost"
            onClick={() => setMuted((value) => !value)}
          >
            {muted
              ? tf(userLanguage, "ui.dashboard.unmute")
              : tf(userLanguage, "ui.dashboard.mute")}
          </button>
        </div>
        {socket !== "open" ? (
          <div className="sos-offline">
            {tf(userLanguage, "ui.dashboard.reconnecting")}
          </div>
        ) : null}
      </div>
    </div>
  );
}
