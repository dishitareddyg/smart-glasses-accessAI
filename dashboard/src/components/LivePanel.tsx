import { useEffect, useRef, useState } from "react";
import { useAppData } from "../lib/appdata";
import { useDashboard } from "../lib/dashboard";
import { formatCoord, formatHeading, osmUrl } from "../lib/format";
import { Compass } from "./Compass";
import { LiveVideo } from "./LiveVideo";
import { PointCloud } from "./PointCloud";
import { StatusPills } from "./StatusPills";

export function LivePanel({ userId }: { userId: string }) {
  const { live, socket, send, resetMap } = useDashboard();
  const { tf, lang } = useAppData();

  const data = live[userId];
  const status = data?.status;
  const pose = data?.pose;
  const gps = data?.gps;
  const language = status?.language ?? lang;

  const [submitted, setSubmitted] = useState(false);
  const submitTimer = useRef<number | null>(null);

  useEffect(() => {
    setSubmitted(false);
    return () => {
      if (submitTimer.current !== null) {
        window.clearTimeout(submitTimer.current);
        submitTimer.current = null;
      }
    };
  }, [userId]);

  const stopSession = () => {
    send({ type: "stop_session", user_id: userId });
  };

  const submitMap = () => {
    if (submitTimer.current !== null) {
      window.clearTimeout(submitTimer.current);
    }
    if (send({ type: "submit_map", user_id: userId })) {
      // The server resets its live map after a submission, so drop the local
      // cloud as well instead of appending new points on top of stale ones.
      resetMap(userId);
      setSubmitted(true);
      submitTimer.current = window.setTimeout(() => {
        setSubmitted(false);
        submitTimer.current = null;
      }, 4000);
    }
  };

  const gpsLat = typeof gps?.lat === "number" ? gps.lat : null;
  const gpsLon = typeof gps?.lon === "number" ? gps.lon : null;
  const disabled = socket !== "open";

  return (
    <section className="live-panel">
      <div className="live-head">
        <div className="live-title">
          <h1>{tf(language, "ui.dashboard.live")}</h1>
          <span
            className={`session-badge ${
              status?.session_active ? "live" : "idle"
            }`}
          >
            <span className="dot" />
            {status?.session_active
              ? tf(language, "ui.dashboard.session_live")
              : tf(language, "ui.dashboard.waiting_session")}
          </span>
        </div>
        <StatusPills live={data} language={language} />
      </div>

      <div className="metrics">
        <div className="metric">
          <span className="metric-label">{tf(language, "ui.dashboard.gps")}</span>
          <span className="metric-value">
            {gpsLat !== null && gpsLon !== null ? (
              <a
                href={osmUrl(gpsLat, gpsLon)}
                target="_blank"
                rel="noreferrer"
              >
                {formatCoord(gpsLat)}, {formatCoord(gpsLon)}
              </a>
            ) : (
              tf(language, "ui.dashboard.no_gps")
            )}
          </span>
          {gpsLat !== null && typeof gps?.accuracy === "number" ? (
            <span className="metric-sub">±{Math.round(gps.accuracy)} m</span>
          ) : null}
        </div>

        <div className="metric">
          <span className="metric-label">
            {tf(language, "ui.dashboard.floor")}
          </span>
          <span className="metric-value">
            {typeof pose?.floor === "number" ? pose.floor : "—"}
          </span>
        </div>

        <div className="metric">
          <span className="metric-label">
            {tf(language, "ui.dashboard.room")}
          </span>
          <span className="metric-value">{pose?.room || "—"}</span>
        </div>

        <div className="metric metric-heading">
          <div>
            <span className="metric-label">
              {tf(language, "ui.dashboard.heading")}
            </span>
            <span className="metric-value">
              {formatHeading(pose?.heading_deg)}
            </span>
          </div>
          <Compass heading={pose?.heading_deg} />
        </div>
      </div>

      <div className="panel-grid">
        <article className="card">
          <header className="card-head">
            <h2>{tf(language, "ui.dashboard.live_video")}</h2>
            {data?.frame ? (
              <span className="card-meta">seq {data.frame.header.seq}</span>
            ) : null}
          </header>
          <LiveVideo live={data} language={language} />
        </article>

        <article className="card card-cloud">
          <header className="card-head">
            <h2>{tf(language, "ui.dashboard.point_cloud")}</h2>
          </header>
          <PointCloud live={data} language={language} userId={userId} />
        </article>
      </div>

      <div className="live-actions">
        <button
          type="button"
          className="btn danger"
          disabled={disabled}
          onClick={stopSession}
        >
          {tf(language, "ui.dashboard.stop_session")}
        </button>
        <button
          type="button"
          className="btn"
          disabled={disabled}
          onClick={submitMap}
        >
          {submitted
            ? tf(language, "ui.dashboard.map_submitted")
            : tf(language, "ui.dashboard.submit_map")}
        </button>
      </div>
    </section>
  );
}
