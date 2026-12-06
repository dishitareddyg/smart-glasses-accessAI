import { useEffect, useMemo, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import {
  saveFloorMap,
  uploadFloorPlan,
  mapFloors,
  type FloorSaveBody,
} from "../lib/api";
import { useAppData } from "../lib/appdata";
import { useAuth } from "../lib/auth";
import {
  floorName,
  imageToWorld,
  pixelDistance,
  polygonCentroid,
  polygonRadius,
  worldToImage,
} from "../lib/mapMath";
import { useFloorImage } from "../lib/useFloorImage";
import type {
  MapFeature,
  MapFloor,
  MapRoomMarker,
  MapZone,
  Vec2,
} from "../types";

type Tool = "origin" | "scale" | "wall" | "room" | "zone" | "feature";

const TOOL_KEYS: { tool: Tool; key: string }[] = [
  { tool: "origin", key: "ui.dashboard.map_origin" },
  { tool: "scale", key: "ui.dashboard.map_scale" },
  { tool: "wall", key: "ui.dashboard.map_walls" },
  { tool: "room", key: "ui.dashboard.map_room" },
  { tool: "zone", key: "ui.dashboard.map_zone" },
  { tool: "feature", key: "ui.dashboard.map_feature" },
];

function useMapToken(): string | null {
  const { session, getAdminToken } = useAuth();
  const [token, setToken] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void (async () => {
      const next =
        session?.kind === "user" ? session.token : await getAdminToken();
      if (active) setToken(next);
    })();
    return () => {
      active = false;
    };
  }, [session, getAdminToken]);

  return token;
}

export function MapEditor() {
  const { session } = useAuth();
  const { t } = useAppData();
  const token = useMapToken();
  const [searchParams] = useSearchParams();

  const [floors, setFloors] = useState<MapFloor[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const [imageVersion, setImageVersion] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<"save" | "upload" | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const [tool, setTool] = useState<Tool>("origin");
  const [origin, setOrigin] = useState<Vec2>([0, 0]);
  const [scale, setScale] = useState(0.02);
  const [scalePoints, setScalePoints] = useState<Vec2[]>([]);
  const [scaleDistance, setScaleDistance] = useState(0);
  const [north, setNorth] = useState(0);
  const [walls, setWalls] = useState<Vec2[][]>([]);
  const [markers, setMarkers] = useState<MapRoomMarker[]>([]);
  const [features, setFeatures] = useState<MapFeature[]>([]);
  const [zones, setZones] = useState<MapZone[]>([]);
  const [draft, setDraft] = useState<Vec2[]>([]);

  const [roomName, setRoomName] = useState("");
  const [zoneReason, setZoneReason] = useState("");
  const [featureClass, setFeatureClass] = useState("elevator");
  const [featureWorking, setFeatureWorking] = useState(true);
  const [featureNote, setFeatureNote] = useState("");

  const [building, setBuilding] = useState("RVC");
  const [floorNumber, setFloorNumber] = useState(0);
  const [file, setFile] = useState<File | null>(null);

  useEffect(() => {
    if (!token) return;
    let active = true;
    setLoading(true);
    void (async () => {
      try {
        const result = await mapFloors(token);
        if (!active) return;
        setFloors(result.floors);
      } catch {
        if (active) setMessage(t("ui.common.error"));
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [token, version, t]);

  const requested = searchParams.get("floor");

  useEffect(() => {
    if (floors.length === 0) {
      setSelectedId(null);
      return;
    }
    if (requested && floors.some((item) => item.id === requested)) {
      setSelectedId(requested);
      return;
    }
    if (!selectedId || !floors.some((item) => item.id === selectedId)) {
      setSelectedId(floors[0].id);
    }
  }, [floors, requested, selectedId]);

  const floor = floors.find((item) => item.id === selectedId) ?? null;
  const { url: imageUrl, loading: imageLoading } = useFloorImage(
    token,
    floor?.id,
    floor?.image_path,
    imageVersion,
  );

  useEffect(() => {
    if (!floor) return;
    setOrigin(floor.origin_px);
    setScale(floor.scale_m_per_px || 0.02);
    setNorth(floor.north_deg || 0);
    setScalePoints(floor.scale_points ?? []);
    const points = floor.scale_points ?? [];
    if (points.length === 2) {
      const px = pixelDistance(points[0], points[1]);
      setScaleDistance(Number((px * (floor.scale_m_per_px || 0.02)).toFixed(2)));
    } else {
      setScaleDistance(0);
    }
    setWalls(floor.walls.map((polyline) => polyline.map(([x, y]) => [x, y] as Vec2)));
    setMarkers(
      floor.markers.map((marker) => ({
        id: marker.id,
        name: marker.name,
        x: marker.x,
        y: marker.y,
        z: marker.z,
      })),
    );
    setFeatures(floor.features.map((feature) => ({ ...feature })));
    setZones(
      floor.zones
        .filter(
          (zone) =>
            zone.source === "manual" &&
            zone.status === "approved" &&
            zone.polygon &&
            zone.polygon.length >= 3,
        )
        .map((zone) => ({ ...zone })),
    );
    setDraft([]);
    setMessage(null);
    // Only reinitialise when a different floor or a new image is loaded.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [floor?.id, floor?.image_path]);

  const width = floor?.image_width ?? 1000;
  const height = floor?.image_height ?? 1000;
  const calibration = useMemo(
    () => ({ origin_px: origin, scale_m_per_px: scale, north_deg: north }),
    [origin, scale, north],
  );

  const worldToPixel = (point: Vec2): Vec2 => worldToImage(point[0], point[1], calibration);
  const pixelToWorld = (point: Vec2): Vec2 => imageToWorld(point[0], point[1], calibration);

  const nextRoomName = (): string => {
    const number = markers.length + 1;
    return `${floor?.floor_number ?? 0}${String(number).padStart(2, "0")}`;
  };

  const onCanvasDown = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (!floor) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const u = ((event.clientX - rect.left) / rect.width) * width;
    const v = ((event.clientY - rect.top) / rect.height) * height;

    if (tool === "origin") {
      setOrigin([u, v]);
      return;
    }
    if (tool === "scale") {
      setScalePoints((points) => (points.length >= 2 ? [[u, v]] : [...points, [u, v]]));
      return;
    }
    if (tool === "wall" || tool === "zone") {
      setDraft((points) => [...points, [u, v]]);
      return;
    }

    const world = imageToWorld(u, v, calibration);
    if (tool === "room") {
      const name = roomName.trim() || nextRoomName();
      setMarkers((items) => [...items, { name, x: world[0], y: world[1], z: 0 }]);
      setRoomName("");
      return;
    }
    if (tool === "feature") {
      setFeatures((items) => [
        ...items,
        {
          class: featureClass,
          x: world[0],
          y: world[1],
          working: featureWorking,
          note: featureNote.trim() || null,
        },
      ]);
    }
  };

  const finishWall = () => {
    if (draft.length < 2) {
      setDraft([]);
      return;
    }
    setWalls((items) => [...items, draft.map(pixelToWorld)]);
    setDraft([]);
  };

  const finishZone = () => {
    if (draft.length < 3) {
      setDraft([]);
      return;
    }
    if (!zoneReason.trim()) {
      setMessage(t("ui.dashboard.map_zone_reason_required"));
      return;
    }
    const polygon = draft.map(pixelToWorld);
    const center = polygonCentroid(polygon);
    setZones((items) => [
      ...items,
      {
        class: "red_zone",
        polygon,
        reason: zoneReason.trim(),
        status: "approved",
        source: "manual",
        x: center[0],
        y: center[1],
        radius: polygonRadius(polygon, center),
      },
    ]);
    setDraft([]);
    setZoneReason("");
    setMessage(null);
  };

  const applyScale = () => {
    if (scalePoints.length !== 2 || scaleDistance <= 0) {
      setMessage(t("ui.dashboard.map_scale_invalid"));
      return;
    }
    const px = pixelDistance(scalePoints[0], scalePoints[1]);
    if (px <= 0) {
      setMessage(t("ui.dashboard.map_scale_invalid"));
      return;
    }
    setScale(scaleDistance / px);
    setMessage(null);
  };

  const save = async () => {
    if (!token || !floor) return;
    setBusy("save");
    setMessage(null);
    const body: FloorSaveBody = {
      origin_px: origin,
      scale_m_per_px: scale,
      scale_points: scalePoints.length === 2 ? scalePoints : null,
      north_deg: north,
      walls,
      markers: markers.map((marker) => ({
        name: marker.name,
        x: marker.x,
        y: marker.y,
        z: marker.z,
      })),
      features: features.map((feature) => ({
        class: feature.class,
        x: feature.x,
        y: feature.y,
        working: feature.working,
        note: feature.note ?? null,
      })),
      zones: zones.map((zone) => ({
        class: zone.class,
        polygon: zone.polygon,
        reason: zone.reason,
      })),
    };
    try {
      await saveFloorMap(token, floor.id, body);
      setMessage(t("ui.dashboard.map_saved"));
      setVersion((value) => value + 1);
    } catch {
      setMessage(t("ui.dashboard.map_save_failed"));
    } finally {
      setBusy(null);
    }
  };

  const upload = async () => {
    if (!token || !file) return;
    setBusy("upload");
    setMessage(null);
    try {
      const result = await uploadFloorPlan(token, building, floorNumber, file);
      setSelectedId(result.floor.id);
      setFile(null);
      setMessage(t("ui.dashboard.map_saved"));
      setImageVersion((value) => value + 1);
      setVersion((value) => value + 1);
    } catch {
      setMessage(t("ui.dashboard.map_upload_failed"));
    } finally {
      setBusy(null);
    }
  };

  if (session?.kind !== "admin") return <Navigate to="/user" replace />;

  const draftPoints = draft.map(([u, v]) => `${u},${v}`).join(" ");

  return (
    <section className="map-editor">
      <header className="live-head">
        <div className="live-title">
          <h1>{t("ui.dashboard.map_editor")}</h1>
          <span className="badge-soft">{floor ? `${floor.building} · ${floorName(floor.floor_number)}` : "—"}</span>
        </div>
        <div className="live-actions">
          <Link className="btn ghost small" to="/admin/review">
            {t("ui.dashboard.map_review")}
          </Link>
          <button type="button" className="btn primary" onClick={() => void save()} disabled={!floor || busy !== null}>
            {busy === "save" ? t("ui.dashboard.map_saving") : t("ui.common.save")}
          </button>
        </div>
      </header>

      <div className="map-floor-strip">
        {floors.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`map-floor-btn${item.id === selectedId ? " active" : ""}`}
            onClick={() => setSelectedId(item.id)}
          >
            {item.building} · {floorName(item.floor_number)}
          </button>
        ))}
      </div>

      <div className="map-editor-grid">
        <aside className="card map-controls">
          <header className="card-head">
            <h2>{t("ui.dashboard.map_upload")}</h2>
          </header>
          <div className="field-row">
            <label className="field">
              <span>{t("ui.dashboard.map_building")}</span>
              <input value={building} onChange={(event) => setBuilding(event.target.value)} />
            </label>
            <label className="field">
              <span>{t("ui.dashboard.map_floor_number")}</span>
              <input
                type="number"
                min={0}
                max={20}
                value={floorNumber}
                onChange={(event) => setFloorNumber(Number(event.target.value))}
              />
            </label>
          </div>
          <label className="field">
            <span>{t("ui.dashboard.map_choose_image")}</span>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(event) => setFile(event.target.files?.[0] ?? null)}
            />
          </label>
          <button type="button" className="btn wide" disabled={!file || busy !== null} onClick={() => void upload()}>
            {busy === "upload" ? t("ui.dashboard.map_uploading") : t("ui.dashboard.map_upload")}
          </button>

          <div className="map-tools">
            {TOOL_KEYS.map((item) => (
              <button
                key={item.tool}
                type="button"
                className={`btn small${tool === item.tool ? " primary" : " ghost"}`}
                onClick={() => {
                  setTool(item.tool);
                  setDraft([]);
                }}
              >
                {t(item.key)}
              </button>
            ))}
          </div>

          <p className="map-hint">
            {tool === "origin"
              ? t("ui.dashboard.map_origin_hint")
              : tool === "scale"
                ? t("ui.dashboard.map_scale_hint")
                : tool === "wall"
                  ? t("ui.dashboard.map_wall_hint")
                  : tool === "zone"
                    ? t("ui.dashboard.map_zone_hint")
                    : t("ui.dashboard.map_click_hint")}
          </p>

          {tool === "scale" ? (
            <div className="map-form-row">
              <label className="field">
                <span>{t("ui.dashboard.map_scale_distance")}</span>
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={scaleDistance}
                  onChange={(event) => setScaleDistance(Number(event.target.value))}
                />
              </label>
              <button type="button" className="btn small" onClick={applyScale}>
                {t("ui.dashboard.map_apply_scale")}
              </button>
            </div>
          ) : null}

          {tool === "room" ? (
            <label className="field">
              <span>{t("ui.dashboard.map_room_name")}</span>
              <input
                value={roomName}
                placeholder={nextRoomName()}
                onChange={(event) => setRoomName(event.target.value)}
              />
            </label>
          ) : null}

          {tool === "zone" ? (
            <label className="field">
              <span>{t("ui.dashboard.map_zone_reason")}</span>
              <input value={zoneReason} onChange={(event) => setZoneReason(event.target.value)} />
            </label>
          ) : null}

          {tool === "feature" ? (
            <div className="map-feature-form">
              <label className="field">
                <span>{t("ui.dashboard.map_feature_class")}</span>
                <select value={featureClass} onChange={(event) => setFeatureClass(event.target.value)}>
                  <option value="elevator">{t("classes.elevator")}</option>
                  <option value="ramp">{t("classes.ramp")}</option>
                  <option value="stairs">{t("classes.stairs")}</option>
                </select>
              </label>
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={featureWorking}
                  onChange={(event) => setFeatureWorking(event.target.checked)}
                />
                {t("ui.dashboard.map_feature_working")}
              </label>
              <label className="field">
                <span>{t("ui.dashboard.map_note")}</span>
                <input value={featureNote} onChange={(event) => setFeatureNote(event.target.value)} />
              </label>
            </div>
          ) : null}

          {draft.length > 0 ? (
            <div className="map-draft-actions">
              {tool === "wall" ? (
                <button type="button" className="btn small primary" onClick={finishWall}>
                  {t("ui.dashboard.map_finish_wall")}
                </button>
              ) : null}
              {tool === "zone" ? (
                <button type="button" className="btn small primary" onClick={finishZone}>
                  {t("ui.dashboard.map_finish_zone")}
                </button>
              ) : null}
              <button type="button" className="btn ghost small" onClick={() => setDraft((points) => points.slice(0, -1))}>
                {t("ui.dashboard.map_undo_point")}
              </button>
              <button type="button" className="btn ghost small" onClick={() => setDraft([])}>
                {t("ui.dashboard.map_clear_draft")}
              </button>
            </div>
          ) : null}

          <div className="map-calibration">
            <label className="field">
              <span>{t("ui.dashboard.map_origin_px")}</span>
              <input
                type="text"
                value={`${origin[0].toFixed(0)}, ${origin[1].toFixed(0)}`}
                readOnly
              />
            </label>
            <label className="field">
              <span>{t("ui.dashboard.map_scale_value")}</span>
              <input
                type="number"
                min={0.0001}
                step="0.0001"
                value={scale}
                onChange={(event) => setScale(Number(event.target.value))}
              />
            </label>
            <label className="field">
              <span>{t("ui.dashboard.map_north")}</span>
              <input
                type="number"
                min={0}
                max={359}
                value={north}
                onChange={(event) => setNorth(Number(event.target.value))}
              />
              <input
                type="range"
                min={0}
                max={359}
                value={north}
                onChange={(event) => setNorth(Number(event.target.value))}
              />
            </label>
          </div>

          {message ? <p className="map-message">{message}</p> : null}
        </aside>

        <div className="card map-canvas-card">
          <header className="card-head">
            <h2>{t("ui.dashboard.map_plan")}</h2>
            <span className="card-meta">
              {width} × {height} px
            </span>
          </header>

          {!floor ? (
            <div className="map-empty inline">
              <span>{loading ? t("ui.common.loading") : t("ui.dashboard.map_no_floors")}</span>
            </div>
          ) : imageLoading ? (
            <div className="map-empty inline">
              <span className="spinner" />
              <span>{t("ui.common.loading")}</span>
            </div>
          ) : imageUrl ? (
            <div className="editor-canvas">
              <img src={imageUrl} alt="" draggable={false} />
              <svg
                className="editor-overlay"
                viewBox={`0 0 ${width} ${height}`}
                preserveAspectRatio="none"
                onPointerDown={onCanvasDown}
              >
                {walls.map((polyline, index) => (
                  <polyline
                    key={`wall-${index}`}
                    points={polyline.map(([x, y]) => worldToPixel([x, y]).join(",")).join(" ")}
                    className="edit-wall"
                  />
                ))}

                {zones.map((zone, index) => (
                  <polygon
                    key={zone.id ?? `zone-${index}`}
                    points={(zone.polygon ?? []).map(([x, y]) => worldToPixel([x, y]).join(",")).join(" ")}
                    className="edit-zone"
                  />
                ))}

                <g className="edit-scale">
                  {scalePoints.map((point, index) => (
                    <circle key={`scale-${index}`} cx={point[0]} cy={point[1]} r={7} />
                  ))}
                  {scalePoints.length === 2 ? (
                    <line
                      x1={scalePoints[0][0]}
                      y1={scalePoints[0][1]}
                      x2={scalePoints[1][0]}
                      y2={scalePoints[1][1]}
                    />
                  ) : null}
                </g>

                <g className="edit-origin">
                  <line x1={origin[0] - 18} y1={origin[1]} x2={origin[0] + 18} y2={origin[1]} />
                  <line x1={origin[0]} y1={origin[1] - 18} x2={origin[0]} y2={origin[1] + 18} />
                  <circle cx={origin[0]} cy={origin[1]} r={4} />
                </g>

                {markers.map((marker, index) => {
                  const [u, v] = worldToPixel([marker.x, marker.y]);
                  return (
                    <g key={marker.id ?? `room-${index}`} className="edit-room">
                      <circle cx={u} cy={v} r={11} />
                      <text x={u} y={v + 4} textAnchor="middle">
                        {marker.name}
                      </text>
                    </g>
                  );
                })}

                {features.map((feature, index) => {
                  const [u, v] = worldToPixel([feature.x, feature.y]);
                  const colour = feature.class === "elevator" && !feature.working ? "#ef4444" : "#4ade80";
                  return (
                    <g key={feature.id ?? `feature-${index}`} className="edit-feature">
                      <rect x={u - 9} y={v - 9} width={18} height={18} rx={4} fill={colour} />
                      <text x={u} y={v + 4} textAnchor="middle" fill="#04121a">
                        {feature.class.slice(0, 1).toUpperCase()}
                      </text>
                    </g>
                  );
                })}

                {draft.length > 0 ? (
                  <polyline
                    points={draftPoints}
                    className={tool === "zone" ? "edit-draft zone" : "edit-draft"}
                  />
                ) : null}
              </svg>
            </div>
          ) : (
            <div className="map-empty inline">
              <span>{t("ui.dashboard.map_no_image")}</span>
            </div>
          )}
        </div>

        <aside className="card map-lists">
          <header className="card-head">
            <h2>{t("ui.dashboard.map_layers")}</h2>
          </header>

          <div className="map-list">
            <strong>{t("ui.dashboard.map_walls")}</strong>
            {walls.length === 0 ? <span className="cloud-muted">{t("ui.dashboard.map_none")}</span> : null}
            {walls.map((polyline, index) => (
              <div key={`wall-row-${index}`} className="map-list-row">
                <span>{t("ui.dashboard.map_wall_item", { count: polyline.length })}</span>
                <button
                  type="button"
                  className="btn ghost small"
                  onClick={() => setWalls((items) => items.filter((_, itemIndex) => itemIndex !== index))}
                >
                  {t("ui.common.delete")}
                </button>
              </div>
            ))}
          </div>

          <div className="map-list">
            <strong>{t("ui.dashboard.map_rooms")}</strong>
            {markers.length === 0 ? <span className="cloud-muted">{t("ui.dashboard.map_none")}</span> : null}
            {markers.map((marker, index) => (
              <div key={marker.id ?? `room-row-${index}`} className="map-list-row">
                <span>{marker.name}</span>
                <button
                  type="button"
                  className="btn ghost small"
                  onClick={() => setMarkers((items) => items.filter((_, itemIndex) => itemIndex !== index))}
                >
                  {t("ui.common.delete")}
                </button>
              </div>
            ))}
          </div>

          <div className="map-list">
            <strong>{t("ui.dashboard.map_red_zones")}</strong>
            {zones.length === 0 ? <span className="cloud-muted">{t("ui.dashboard.map_none")}</span> : null}
            {zones.map((zone, index) => (
              <div key={zone.id ?? `zone-row-${index}`} className="map-list-row">
                <span>{zone.reason}</span>
                <button
                  type="button"
                  className="btn ghost small"
                  onClick={() => setZones((items) => items.filter((_, itemIndex) => itemIndex !== index))}
                >
                  {t("ui.common.delete")}
                </button>
              </div>
            ))}
          </div>

          <div className="map-list">
            <strong>{t("ui.dashboard.map_features")}</strong>
            {features.length === 0 ? <span className="cloud-muted">{t("ui.dashboard.map_none")}</span> : null}
            {features.map((feature, index) => (
              <div key={feature.id ?? `feature-row-${index}`} className="map-list-row">
                <span>
                  {t(`classes.${feature.class}`)} · {feature.working ? t("ui.dashboard.map_working") : t("ui.dashboard.map_not_working")}
                </span>
                <button
                  type="button"
                  className="btn ghost small"
                  onClick={() => setFeatures((items) => items.filter((_, itemIndex) => itemIndex !== index))}
                >
                  {t("ui.common.delete")}
                </button>
              </div>
            ))}
          </div>
        </aside>
      </div>
    </section>
  );
}
