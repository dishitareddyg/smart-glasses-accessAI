import { useThree } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import * as THREE from "three";
import { MapCanvas, MapLabel } from "./MapCanvas";
import { mapFloors } from "../lib/api";
import { useAppData } from "../lib/appdata";
import { useAuth } from "../lib/auth";
import { useDashboard } from "../lib/dashboard";
import { floorName, imageToWorld } from "../lib/mapMath";
import { useFloorImage } from "../lib/useFloorImage";
import type {
  MapDetectedMarker,
  MapFeature,
  MapFloor,
  MapZone,
  Marker,
  PoseMessage,
  Vec2,
} from "../types";

function FloorPlane({
  floor,
  texture,
}: {
  floor: MapFloor;
  texture: THREE.Texture | null;
}) {
  const width = floor.image_width ?? 1000;
  const height = floor.image_height ?? 1000;
  const scale = floor.scale_m_per_px || 0.02;
  const calibration = {
    origin_px: floor.origin_px,
    scale_m_per_px: scale,
    north_deg: floor.north_deg,
  };
  const [cx, cy] = imageToWorld(width / 2, height / 2, calibration);
  const north = (floor.north_deg * Math.PI) / 180;

  return (
    <group position={[cx, 0, -cy]} rotation={[0, -north, 0]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.003, 0]}>
        <planeGeometry args={[width * scale, height * scale]} />
        {texture ? (
          <meshBasicMaterial map={texture} toneMapped={false} side={THREE.DoubleSide} />
        ) : (
          <meshBasicMaterial color="#596e60" side={THREE.DoubleSide} />
        )}
      </mesh>
    </group>
  );
}

function WallSegment({
  a,
  b,
  height,
}: {
  a: Vec2;
  b: Vec2;
  height: number;
}) {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const length = Math.hypot(dx, dy);
  if (length < 0.01) return null;
  return (
    <mesh
      position={[(a[0] + b[0]) / 2, height / 2, -(a[1] + b[1]) / 2]}
      rotation={[0, Math.atan2(dy, dx), 0]}
    >
      <boxGeometry args={[length, height, 0.12]} />
      <meshStandardMaterial
        color="#d3c9b0"
        emissive="#0ea5e9"
        emissiveIntensity={0.12}
        roughness={0.8}
        transparent
        opacity={0.62}
      />
    </mesh>
  );
}

function Walls({ walls, height }: { walls: Vec2[][]; height: number }) {
  return (
    <>
      {walls.map((polyline, index) =>
        polyline.slice(1).map((point, pointIndex) => (
          <WallSegment
            key={`${index}-${pointIndex}`}
            a={polyline[pointIndex]}
            b={point}
            height={height}
          />
        )),
      )}
    </>
  );
}

function ZoneMesh({ zone }: { zone: MapZone }) {
  const polygon = zone.polygon;
  const geometry = useMemo(() => {
    if (!polygon || polygon.length < 3) return null;
    const shape = new THREE.Shape(
      polygon.map(([x, y]) => new THREE.Vector2(x, y)),
    );
    const next = new THREE.ShapeGeometry(shape);
    next.rotateX(-Math.PI / 2);
    return next;
  }, [polygon]);

  useEffect(() => () => geometry?.dispose(), [geometry]);

  if (!geometry) {
    const radius = Math.max(0.3, zone.radius || 1);
    return (
      <mesh
        position={[zone.x, 0.02, -zone.y]}
        rotation={[-Math.PI / 2, 0, 0]}
      >
        <circleGeometry args={[radius, 40]} />
        <meshBasicMaterial
          color="#ef4444"
          transparent
          opacity={0.32}
          side={THREE.DoubleSide}
          depthWrite={false}
        />
      </mesh>
    );
  }

  return (
    <mesh geometry={geometry} position={[0, 0.02, 0]}>
      <meshBasicMaterial
        color="#ef4444"
        transparent
        opacity={0.32}
        side={THREE.DoubleSide}
        depthWrite={false}
      />
    </mesh>
  );
}

function RoomMarkers({ markers }: { markers: MapFloor["markers"] }) {
  return (
    <>
      {markers.map((marker) => (
        <group key={marker.id ?? marker.name} position={[marker.x, 0.01, -marker.y]}>
          <mesh rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[0.18, 0.27, 32]} />
            <meshBasicMaterial color="#38bdf8" side={THREE.DoubleSide} />
          </mesh>
          <MapLabel
            position={[0, 0.35, 0]}
            center
            distanceFactor={16}
            zIndexRange={[20, 0]}
          >
            <span className="marker-label room">{marker.name}</span>
          </MapLabel>
        </group>
      ))}
    </>
  );
}

function featureColor(feature: MapFeature): string {
  if (feature.class === "elevator") {
    return feature.working ? "#4ade80" : "#ef4444";
  }
  if (feature.class === "ramp") return "#38bdf8";
  if (feature.class === "stairs") return "#f59e0b";
  return "#a78bfa";
}

function FeatureMarkers({ features }: { features: MapFeature[] }) {
  const { bundleFor, lang } = useAppData();
  const classes = bundleFor(lang).classes;
  return (
    <>
      {features.map((feature, index) => (
        <group
          key={feature.id ?? `${feature.class}-${index}`}
          position={[feature.x, 0.02, -feature.y]}
        >
          <mesh position={[0, 0.2, 0]}>
            <cylinderGeometry args={[0.14, 0.14, 0.4, 16]} />
            <meshStandardMaterial
              color={featureColor(feature)}
              emissive={featureColor(feature)}
              emissiveIntensity={0.35}
            />
          </mesh>
          <MapLabel
            position={[0, 0.55, 0]}
            center
            distanceFactor={16}
            zIndexRange={[20, 0]}
          >
            <span className="marker-label feature">
              {classes[feature.class] ?? feature.class}
              {feature.class === "elevator" && !feature.working ? " · ✕" : ""}
            </span>
          </MapLabel>
        </group>
      ))}
    </>
  );
}

function DetectedMarkers({ markers }: { markers: MapDetectedMarker[] }) {
  const geometry = useMemo(() => {
    const positions = new Float32Array(markers.length * 3);
    markers.forEach((marker, index) => {
      positions[index * 3] = marker.x;
      positions[index * 3 + 1] = marker.z + 0.25;
      positions[index * 3 + 2] = -marker.y;
    });
    const next = new THREE.BufferGeometry();
    next.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    return next;
  }, [markers]);

  useEffect(() => () => geometry.dispose(), [geometry]);
  if (markers.length === 0) return null;

  return (
    <points geometry={geometry} frustumCulled={false}>
      <pointsMaterial size={0.18} color="#fbbf24" sizeAttenuation />
    </points>
  );
}

function distanceSq(marker: Marker, x: number, y: number): number {
  return (marker.x - x) ** 2 + (marker.y - y) ** 2;
}

function LiveMarkers({
  markers,
  userX,
  userY,
}: {
  markers: Marker[];
  userX: number;
  userY: number;
}) {
  const { bundleFor, lang } = useAppData();
  const classes = bundleFor(lang).classes;

  const geometry = useMemo(() => {
    const positions = new Float32Array(markers.length * 3);
    markers.forEach((marker, index) => {
      positions[index * 3] = marker.x;
      positions[index * 3 + 1] = marker.z + 0.2;
      positions[index * 3 + 2] = -marker.y;
    });
    const next = new THREE.BufferGeometry();
    next.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    return next;
  }, [markers]);

  useEffect(() => () => geometry.dispose(), [geometry]);

  const nearest = useMemo(
    () =>
      [...markers]
        .sort((a, b) => distanceSq(a, userX, userY) - distanceSq(b, userX, userY))
        .slice(0, 16),
    [markers, userX, userY],
  );

  if (markers.length === 0) return null;

  return (
    <>
      <points geometry={geometry} frustumCulled={false}>
        <pointsMaterial size={0.2} color="#f472b6" sizeAttenuation />
      </points>
      {nearest.map((marker) => (
        <MapLabel
          key={marker.id}
          position={[marker.x, marker.z + 0.5, -marker.y]}
          center
          distanceFactor={16}
          zIndexRange={[15, 0]}
        >
          <span className="marker-label live-marker">
            {classes[marker.class] ?? marker.class}
          </span>
        </MapLabel>
      ))}
    </>
  );
}

function UserMarker({ pose, name }: { pose: PoseMessage; name: string }) {
  const heading = (pose.heading_deg * Math.PI) / 180;
  return (
    <group position={[pose.x, 0.06, -pose.y]} rotation={[0, -heading, 0]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, -0.3]}>
        <coneGeometry args={[0.18, 0.6, 20]} />
        <meshStandardMaterial
          color="#38bdf8"
          emissive="#0ea5e9"
          emissiveIntensity={0.7}
          roughness={0.4}
        />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.26, 0.34, 40]} />
        <meshBasicMaterial color="#38bdf8" side={THREE.DoubleSide} />
      </mesh>
      <MapLabel
        position={[0, 0.55, 0]}
        center
        distanceFactor={16}
        zIndexRange={[25, 0]}
      >
        <span className="marker-label user">{name}</span>
      </MapLabel>
    </group>
  );
}

interface ControlsLike {
  target: THREE.Vector3;
  update: () => void;
}

function FitView({
  center,
  span,
  nonce,
}: {
  center: [number, number, number];
  span: number;
  nonce: string | number;
}) {
  const camera = useThree((state) => state.camera);
  const controls = useThree((state) => state.controls) as ControlsLike | null;
  const focusRef = useRef({ center, span });
  focusRef.current = { center, span };

  useEffect(() => {
    if (!controls) return;
    const focus = focusRef.current;
    camera.position.set(
      focus.center[0] + focus.span * 0.75,
      focus.span * 0.9,
      focus.center[2] + focus.span * 0.75,
    );
    controls.target.set(focus.center[0], 0, focus.center[2]);
    controls.update();
  }, [nonce, controls, camera]);

  return null;
}

export function BuildingMap3D() {
  const { session, getAdminToken } = useAuth();
  const { t, config } = useAppData();
  const { live } = useDashboard();

  const [token, setToken] = useState<string | null>(null);
  const [floors, setFloors] = useState<MapFloor[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [manual, setManual] = useState(false);
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [fitNonce, setFitNonce] = useState(0);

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

  useEffect(() => {
    if (!token) return;
    let active = true;
    setLoading(true);
    setError(null);
    void (async () => {
      try {
        const result = await mapFloors(token);
        if (!active) return;
        setFloors(result.floors);
        setLoading(false);
      } catch {
        if (!active) return;
        setError(t("ui.common.error"));
        setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [token, reload, t]);

  useEffect(() => {
    if (floors.length === 0) {
      setSelectedId(null);
      return;
    }
    if (!manual) {
      const poseFloor = Object.values(live)
        .map((item) => item.pose?.floor)
        .find((value) => typeof value === "number");
      const match = floors.find((floor) => floor.floor_number === poseFloor);
      const target = match ?? floors[0];
      if (target.id !== selectedId) setSelectedId(target.id);
      return;
    }
    if (!floors.some((floor) => floor.id === selectedId)) {
      setSelectedId(floors[0].id);
    }
  }, [floors, live, manual, selectedId]);

  const floor = floors.find((item) => item.id === selectedId) ?? null;
  const { url: imageUrl } = useFloorImage(
    token,
    floor?.id,
    floor?.image_path,
    reload,
  );

  const [texture, setTexture] = useState<THREE.Texture | null>(null);
  useEffect(() => {
    if (!imageUrl) {
      setTexture(null);
      return;
    }
    let active = true;
    let loadedTexture: THREE.Texture | null = null;
    const loader = new THREE.TextureLoader();
    loader.load(imageUrl, (loaded) => {
      if (!active) {
        loaded.dispose();
        return;
      }
      loaded.colorSpace = THREE.SRGBColorSpace;
      loaded.anisotropy = 4;
      loadedTexture = loaded;
      setTexture(loaded);
    });
    return () => {
      active = false;
      if (loadedTexture) loadedTexture.dispose();
    };
  }, [imageUrl]);

  const currentFloorNumber = floor?.floor_number ?? 0;
  const users = Object.entries(live)
    .filter(([, item]) => item.pose && item.pose.floor === currentFloorNumber)
    .map(([id, item]) => ({ id, pose: item.pose as PoseMessage }));

  const liveMarkers = useMemo(() => {
    const seen = new Set<string>();
    const merged: Marker[] = [];
    for (const item of Object.values(live)) {
      for (const marker of item.markers) {
        if (marker.floor !== currentFloorNumber) continue;
        if (seen.has(marker.id)) continue;
        seen.add(marker.id);
        merged.push(marker);
      }
    }
    return merged;
  }, [live, currentFloorNumber]);

  const userX = users[0]?.pose.x ?? 0;
  const userY = users[0]?.pose.y ?? 0;

  const center = useMemo<[number, number, number]>(() => {
    if (!floor) return [0, 0, 0];
    const width = floor.image_width ?? 1000;
    const height = floor.image_height ?? 1000;
    const [cx, cy] = imageToWorld(width / 2, height / 2, {
      origin_px: floor.origin_px,
      scale_m_per_px: floor.scale_m_per_px || 0.02,
      north_deg: floor.north_deg,
    });
    return [cx, 0, -cy];
  }, [floor]);

  const span = floor
    ? Math.max(
        8,
        (floor.image_width ?? 1000) * (floor.scale_m_per_px || 0.02),
        (floor.image_height ?? 1000) * (floor.scale_m_per_px || 0.02),
      )
    : 20;

  const selectFloor = (id: string) => {
    setSelectedId(id);
    setManual(true);
    setFitNonce((value) => value + 1);
  };

  const approvedZones =
    floor?.zones.filter((zone) => zone.status === "approved") ?? [];

  return (
    <div className="building-map">
      <div className="map-floors" role="group" aria-label={t("ui.dashboard.map_floors")}>
        {floors.map((item) => (
          <button
            key={item.id}
            type="button"
            className={`map-floor-btn${item.id === selectedId ? " active" : ""}`}
            onClick={() => selectFloor(item.id)}
          >
            {item.building} · {floorName(item.floor_number)}
          </button>
        ))}
      </div>

      <div className="map-toolbar">
        <button
          type="button"
          className="btn ghost small"
          onClick={() => setReload((value) => value + 1)}
        >
          {t("ui.dashboard.map_refresh")}
        </button>
        {floor && session?.kind === "admin" ? (
          <Link className="btn small" to={`/admin/map?floor=${floor.id}`}>
            {t("ui.dashboard.edit_map")}
          </Link>
        ) : null}
      </div>

      <div className="map-viewport">
        {floor ? (
          <MapCanvas
            camera={{ position: [10, 12, 14], fov: 50, near: 0.05, far: 600 }}
            dpr={[1, 2]}
            gl={{ antialias: true }}
            style={{ position: "absolute" }}
            aria-label={t("ui.dashboard.building_map")}
          >
            <color attach="background" args={["#26342d"]} />
            <ambientLight intensity={0.85} />
            <directionalLight position={[12, 24, 10]} intensity={1.1} />
            <gridHelper args={[80, 80, "#6b7f70", "#425549"]} />
            <FloorPlane floor={floor} texture={texture} />
            <Walls
              walls={floor.walls}
              height={config.map.wall_height_m ?? 3}
            />
            {approvedZones.map((zone) => (
              <ZoneMesh key={zone.id ?? `${zone.x}-${zone.y}`} zone={zone} />
            ))}
            <RoomMarkers markers={floor.markers} />
            <FeatureMarkers features={floor.features} />
            <DetectedMarkers markers={floor.detected} />
            <LiveMarkers markers={liveMarkers} userX={userX} userY={userY} />
            {users.map((item) => (
              <UserMarker
                key={item.id}
                pose={item.pose}
                name={item.pose.room || item.id.slice(0, 6)}
              />
            ))}
            <OrbitControls
              makeDefault
              enableDamping
              dampingFactor={0.08}
              maxPolarAngle={Math.PI / 2.02}
              minDistance={0.5}
              maxDistance={250}
            />
            <FitView center={center} span={span} nonce={`${floor.id}-${fitNonce}`} />
          </MapCanvas>
        ) : null}

        {loading ? (
          <div className="map-empty" role="status">
            <span className="spinner" />
            <span>{t("ui.common.loading")}</span>
          </div>
        ) : error ? (
          <div className="map-empty" role="status">
            <span>{error}</span>
          </div>
        ) : floors.length === 0 ? (
          <div className="map-empty" role="status">
            <span>{t("ui.dashboard.map_no_floors")}</span>
            {session?.kind === "admin" ? (
              <Link className="btn primary small" to="/admin/map">
                {t("ui.dashboard.edit_map")}
              </Link>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="map-legend">
        <span>
          <i className="legend-swatch wall" /> {t("ui.dashboard.map_walls")}
        </span>
        <span>
          <i className="legend-swatch zone" /> {t("ui.dashboard.map_red_zones")}
        </span>
        <span>
          <i className="legend-swatch room" /> {t("ui.dashboard.map_rooms")}
        </span>
        <span>
          <i className="legend-swatch live" /> {t("ui.dashboard.map_live_users")}
        </span>
      </div>

      <div className="map-actions">
        <button
          type="button"
          className="btn ghost small"
          onClick={() => setFitNonce((value) => value + 1)}
        >
          {t("ui.dashboard.recenter")}
        </button>
      </div>
    </div>
  );
}
