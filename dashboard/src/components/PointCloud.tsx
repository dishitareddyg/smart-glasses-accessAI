import { useThree } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import * as THREE from "three";
import { MapCanvas, MapLabel } from "./MapCanvas";
import { useAppData } from "../lib/appdata";
import type { UserLive } from "../lib/dashboard";
import type { Language, Marker, PoseMessage } from "../types";

function Cloud({ live }: { live: UserLive }) {
  const geometry = useMemo(() => new THREE.BufferGeometry(), []);

  useEffect(() => {
    return () => {
      geometry.dispose();
    };
  }, [geometry]);

  useEffect(() => {
    geometry.setAttribute(
      "position",
      new THREE.BufferAttribute(live.points, 3),
    );
    geometry.setAttribute("color", new THREE.BufferAttribute(live.colors, 3));
    geometry.setDrawRange(0, live.count);
  }, [geometry, live.points, live.colors]);

  useEffect(() => {
    geometry.setDrawRange(0, live.count);
    const position = geometry.getAttribute("position");
    const color = geometry.getAttribute("color");
    if (position) position.needsUpdate = true;
    if (color) color.needsUpdate = true;
  }, [geometry, live.count, live.version]);

  return (
    <points geometry={geometry} frustumCulled={false}>
      <pointsMaterial size={0.06} vertexColors sizeAttenuation />
    </points>
  );
}

function MarkerCloud({ markers }: { markers: Marker[] }) {
  const geometry = useMemo(() => {
    const positions = new Float32Array(markers.length * 3);
    markers.forEach((marker, index) => {
      positions[index * 3] = marker.x;
      positions[index * 3 + 1] = marker.z;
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
      <pointsMaterial size={0.16} color="#fbbf24" sizeAttenuation />
    </points>
  );
}

function distanceSq(marker: Marker, x: number, y: number): number {
  const dx = marker.x - x;
  const dy = marker.y - y;
  return dx * dx + dy * dy;
}

function MarkerLabels({
  markers,
  language,
  userX,
  userY,
}: {
  markers: Marker[];
  language: Language;
  userX: number;
  userY: number;
}) {
  const { bundleFor } = useAppData();
  const classes = bundleFor(language).classes;

  const nearest = useMemo(
    () =>
      [...markers]
        .sort((a, b) => distanceSq(a, userX, userY) - distanceSq(b, userX, userY))
        .slice(0, 20),
    [markers, userX, userY],
  );

  return (
    <>
      {nearest.map((marker) => (
        <MapLabel
          key={marker.id}
          position={[marker.x, marker.z + 0.25, -marker.y]}
          center
          distanceFactor={14}
          zIndexRange={[10, 0]}
        >
          <span className="marker-label">
            {classes[marker.class] ?? marker.class}
          </span>
        </MapLabel>
      ))}
    </>
  );
}

function UserMarker({ pose }: { pose: PoseMessage | null | undefined }) {
  if (!pose) return null;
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
    </group>
  );
}

interface ControlsLike {
  target: THREE.Vector3;
  update: () => void;
}

function Recenter({
  focus,
  nonce,
}: {
  focus: [number, number, number];
  nonce: number;
}) {
  const camera = useThree((state) => state.camera);
  const controls = useThree((state) => state.controls) as ControlsLike | null;
  const focusRef = useRef(focus);
  focusRef.current = focus;

  useEffect(() => {
    if (!controls) return;
    const [x, y, z] = focusRef.current;
    controls.target.set(x, y, z);
    camera.position.set(x + 6, y + 6, z + 8);
    controls.update();
    // Only recenter when the button is pressed, not on every pose update.
  }, [nonce, controls, camera]);

  return null;
}

export function PointCloud({
  live,
  language,
  userId,
}: {
  live: UserLive | undefined;
  language: Language;
  userId: string;
}) {
  const { tf } = useAppData();
  const [nonce, setNonce] = useState(0);

  const pose = live?.pose ?? null;
  const userX = pose?.x ?? 0;
  const userY = pose?.y ?? 0;

  const sameFloor = useMemo(() => {
    const markers = live?.markers ?? [];
    if (!pose) return markers;
    return markers.filter((marker) => marker.floor === pose.floor);
  }, [live?.markers, pose]);

  const otherFloors = (live?.markers.length ?? 0) - sameFloor.length;
  const points = live?.count ?? 0;

  return (
    <div className="cloud-wrap">
      <MapCanvas
        camera={{ position: [7, 7, 9], fov: 55, near: 0.05, far: 250 }}
        dpr={[1, 2]}
        gl={{ antialias: true }}
        aria-label={tf(language, "ui.dashboard.point_cloud")}
      >
        <color attach="background" args={["#26342d"]} />
        <ambientLight intensity={0.75} />
        <directionalLight position={[6, 12, 8]} intensity={1.1} />
        <gridHelper args={[48, 48, "#6b7f70", "#425549"]} />
        {live ? <Cloud live={live} key={userId} /> : null}
        <MarkerCloud markers={sameFloor} />
        {live ? (
          <MarkerLabels
            markers={sameFloor}
            language={language}
            userX={userX}
            userY={userY}
          />
        ) : null}
        <UserMarker pose={pose} />
        <OrbitControls
          makeDefault
          enableDamping
          dampingFactor={0.08}
          maxPolarAngle={Math.PI / 2.05}
        />
        <Recenter focus={[userX, 0.5, -userY]} nonce={nonce} />
      </MapCanvas>

      <div className="cloud-overlay">
        <span>
          {points.toLocaleString()} {tf(language, "ui.dashboard.points")}
        </span>
        <span>
          {sameFloor.length.toLocaleString()}{" "}
          {tf(language, "ui.dashboard.markers")}
        </span>
        {otherFloors > 0 ? (
          <span className="cloud-muted">
            {tf(language, "ui.dashboard.other_floors", { count: otherFloors })}
          </span>
        ) : null}
      </div>

      <div className="cloud-actions">
        <button
          type="button"
          className="btn ghost small"
          onClick={() => setNonce((value) => value + 1)}
        >
          {tf(language, "ui.dashboard.recenter")}
        </button>
      </div>

      {!live || (points === 0 && sameFloor.length === 0) ? (
        <div className="cloud-empty">
          <span>{tf(language, "ui.dashboard.no_map")}</span>
        </div>
      ) : null}
    </div>
  );
}
