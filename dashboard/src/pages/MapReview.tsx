import { useEffect, useMemo, useState } from "react";
import { Link, Navigate } from "react-router-dom";
import {
  ApiError,
  adminMapZones,
  adminSubmissions,
  approveMapZone,
  approveSubmission,
  mapFloors,
  rejectMapZone,
  rejectSubmission,
  submissionPoints,
} from "../lib/api";
import { useAppData } from "../lib/appdata";
import { useAuth } from "../lib/auth";
import { floorName } from "../lib/mapMath";
import { SubmissionPreview } from "../components/SubmissionPreview";
import type {
  MapFloor,
  MapSubmission,
  MapZone,
  SubmissionPointsResponse,
} from "../types";

type Point = [number, number, number, number, number, number];

const AUTO_REASONS: Record<string, string> = {
  stairs_without_stepfree: "ui.dashboard.map_reason_stairs",
};

function zoneReason(zone: MapZone, t: (path: string) => string): string {
  const code = zone.reason || "";
  const key = AUTO_REASONS[code];
  return key ? t(key) : code;
}

function statusLabel(
  status: string,
  t: (path: string) => string,
): string {
  if (status === "approved") return t("ui.dashboard.map_status_approved");
  if (status === "rejected") return t("ui.dashboard.map_status_rejected");
  return t("ui.dashboard.map_status_pending");
}

function floorLabel(floor: MapFloor): string {
  return `${floor.building} · ${floorName(floor.floor_number)}`;
}

export function MapReview() {
  const { session, getAdminToken } = useAuth();
  const { t } = useAppData();

  const [token, setToken] = useState<string | null>(null);
  const [floors, setFloors] = useState<MapFloor[]>([]);
  const [submissions, setSubmissions] = useState<MapSubmission[]>([]);
  const [zones, setZones] = useState<MapZone[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [points, setPoints] = useState<Point[]>([]);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [approveFloor, setApproveFloor] = useState<string>("");
  const [note, setNote] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (session?.kind !== "admin") return;
    let active = true;
    void (async () => {
      const next = await getAdminToken();
      if (active) setToken(next);
    })();
    return () => {
      active = false;
    };
  }, [session, getAdminToken]);

  useEffect(() => {
    if (!token) return;
    let active = true;
    setLoading(true);
    setError(null);
    void (async () => {
      try {
        const [floorResult, submissionResult, zoneResult] = await Promise.all([
          mapFloors(token),
          adminSubmissions(token),
          adminMapZones(token, "pending"),
        ]);
        if (!active) return;
        setFloors(floorResult.floors);
        setSubmissions(submissionResult.submissions);
        setZones(zoneResult.zones);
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
  }, [token, version, t]);

  const selected = useMemo(
    () => submissions.find((item) => item.id === selectedId) ?? null,
    [submissions, selectedId],
  );

  useEffect(() => {
    if (!selected) {
      setPoints([]);
      return;
    }
    setApproveFloor(selected.floor_id ?? "");
    setNote("");
  }, [selected]);

  useEffect(() => {
    if (!token || !selected) {
      setPoints([]);
      return;
    }
    let active = true;
    setPreviewLoading(true);
    setPoints([]);
    void (async () => {
      try {
        const result: SubmissionPointsResponse = await submissionPoints(
          token,
          selected.id,
        );
        if (active) setPoints(result.points as Point[]);
      } catch {
        if (active) setPoints([]);
      } finally {
        if (active) setPreviewLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [token, selected]);

  if (session?.kind !== "admin") return <Navigate to="/user" replace />;

  const submissionMarkers = selected?.payload.markers ?? [];

  const doApproveSubmission = async () => {
    if (!token || !selected) return;
    setBusy(`submission-${selected.id}`);
    try {
      await approveSubmission(
        token,
        selected.id,
        approveFloor || selected.floor_id,
        note.trim() || null,
      );
      setSelectedId(null);
      setVersion((value) => value + 1);
    } catch {
      setError(t("ui.common.error"));
    } finally {
      setBusy(null);
    }
  };

  const doRejectSubmission = async () => {
    if (!token || !selected) return;
    setBusy(`submission-${selected.id}`);
    try {
      await rejectSubmission(token, selected.id, note.trim() || null);
      setSelectedId(null);
      setVersion((value) => value + 1);
    } catch {
      setError(t("ui.common.error"));
    } finally {
      setBusy(null);
    }
  };

  const decideZone = async (zone: MapZone, approve: boolean) => {
    if (!token || !zone.id) return;
    setBusy(`zone-${zone.id}`);
    try {
      if (approve) await approveMapZone(token, zone.id);
      else await rejectMapZone(token, zone.id);
      setZones((items) => items.filter((item) => item.id !== zone.id));
    } catch {
      setError(t("ui.common.error"));
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="map-editor map-review">
      <header className="live-head">
        <div className="live-title">
          <h1>{t("ui.dashboard.map_review")}</h1>
          <span className="badge-soft">{t("ui.dashboard.map_review_subtitle")}</span>
        </div>
        <div className="live-actions">
          <Link className="btn ghost small" to="/admin/map">
            {t("ui.dashboard.map_editor")}
          </Link>
          <button
            type="button"
            className="btn ghost small"
            onClick={() => setVersion((value) => value + 1)}
          >
            {t("ui.common.retry")}
          </button>
        </div>
      </header>

      {error ? <p className="map-message error">{error}</p> : null}

      <div className="map-editor-grid">
        <aside className="card map-controls">
          <header className="card-head">
            <h2>{t("ui.dashboard.map_submissions")}</h2>
            <span className="card-meta">{submissions.length}</span>
          </header>
          {loading ? (
            <div className="map-empty inline">
              <span className="spinner" />
              <span>{t("ui.common.loading")}</span>
            </div>
          ) : submissions.length === 0 ? (
            <span className="cloud-muted">
              {t("ui.dashboard.map_no_submissions")}
            </span>
          ) : (
            <div className="map-list">
              {submissions.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`map-list-row selectable${
                    item.id === selectedId ? " active" : ""
                  }`}
                  onClick={() => setSelectedId(item.id)}
                >
                  <span>
                    {item.user_name || item.user_id.slice(0, 8)} ·{" "}
                    {item.payload.points ?? 0} {t("ui.dashboard.points")} ·{" "}
                    {statusLabel(item.status, t)}
                  </span>
                  <span className="cloud-muted">
                    {item.created_at
                      ? new Date(item.created_at).toLocaleString()
                      : ""}
                  </span>
                </button>
              ))}
            </div>
          )}

          <header className="card-head">
            <h2>{t("ui.dashboard.map_pending_zones")}</h2>
            <span className="card-meta">{zones.length}</span>
          </header>
          {zones.length === 0 ? (
            <span className="cloud-muted">
              {t("ui.dashboard.map_no_zones")}
            </span>
          ) : (
            <div className="map-list">
              {zones.map((zone) => (
                <div key={zone.id} className="map-list-row">
                  <span>
                    {zone.building ? `${zone.building} · ` : ""}
                    {floorName(zone.floor_number ?? 0)} ·{" "}
                    {zoneReason(zone, t)}
                  </span>
                  <span className="map-draft-actions">
                    <button
                      type="button"
                      className="btn small primary"
                      disabled={busy === `zone-${zone.id}`}
                      onClick={() => void decideZone(zone, true)}
                    >
                      {t("ui.dashboard.map_approve")}
                    </button>
                    <button
                      type="button"
                      className="btn ghost small"
                      disabled={busy === `zone-${zone.id}`}
                      onClick={() => void decideZone(zone, false)}
                    >
                      {t("ui.dashboard.map_reject")}
                    </button>
                  </span>
                </div>
              ))}
            </div>
          )}
        </aside>

        <div className="card map-canvas-card">
          <header className="card-head">
            <h2>{t("ui.dashboard.map_preview")}</h2>
            {selected ? (
              <span className="card-meta">{submissionMarkers.length} {t("ui.dashboard.markers")}</span>
            ) : null}
          </header>

          {!selected ? (
            <div className="map-empty inline">
              <span>{t("ui.dashboard.map_select_submission")}</span>
            </div>
          ) : previewLoading ? (
            <div className="map-empty inline">
              <span className="spinner" />
              <span>{t("ui.common.loading")}</span>
            </div>
          ) : (
            <>
              <SubmissionPreview points={points} markers={submissionMarkers} />

              <div className="map-calibration">
                <label className="field">
                  <span>{t("ui.dashboard.map_approve_floor")}</span>
                  <select
                    value={approveFloor}
                    onChange={(event) => setApproveFloor(event.target.value)}
                  >
                    <option value="">{t("ui.dashboard.map_choose_floor")}</option>
                    {floors.map((floor) => (
                      <option key={floor.id} value={floor.id}>
                        {floorLabel(floor)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>{t("ui.dashboard.map_review_note")}</span>
                  <input
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                  />
                </label>
              </div>

              {selected.status === "pending" ? (
                <div className="map-draft-actions">
                  <button
                    type="button"
                    className="btn primary"
                    disabled={
                      busy === `submission-${selected.id}` ||
                      !(approveFloor || selected.floor_id)
                    }
                    onClick={() => void doApproveSubmission()}
                  >
                    {t("ui.dashboard.map_approve")}
                  </button>
                  <button
                    type="button"
                    className="btn ghost"
                    disabled={busy === `submission-${selected.id}`}
                    onClick={() => void doRejectSubmission()}
                  >
                    {t("ui.dashboard.map_reject")}
                  </button>
                </div>
              ) : (
                <p className="map-hint">
                  {statusLabel(selected.status, t)}
                  {selected.review_note ? ` · ${selected.review_note}` : ""}
                </p>
              )}
            </>
          )}
        </div>

        <aside className="card map-lists">
          <header className="card-head">
            <h2>{t("ui.dashboard.map_floors")}</h2>
          </header>
          <div className="map-list">
            {floors.length === 0 ? (
              <span className="cloud-muted">
                {t("ui.dashboard.map_no_floors")}
              </span>
            ) : null}
            {floors.map((floor) => (
              <div key={floor.id} className="map-list-row">
                <span>{floorLabel(floor)}</span>
                <span className="cloud-muted">
                  {floor.zones.filter((zone) => zone.status === "pending").length}{" "}
                  {t("ui.dashboard.map_pending_zones")}
                </span>
              </div>
            ))}
          </div>
        </aside>
      </div>
    </section>
  );
}
