import { useThree } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { MapCanvas, MapLabel } from "./MapCanvas";
import { useAppData } from "../lib/appdata";
import type { Marker } from "../types";

type Point = [number, number, number, number, number, number];

function Cloud({ points }: { points: Point[] }) {
  const geometry = useMemo(() => {
    const positions = new Float32Array(points.length * 3);
    const colors = new Float32Array(points.length * 3);
    points.forEach((point, index) => {
      positions[index * 3] = point[0];
      positions[index * 3 + 1] = point[2];
      positions[index * 3 + 2] = -point[1];
      colors[index * 3] = point[3] / 255;
      colors[index * 3 + 1] = point[4] / 255;
      colors[index * 3 + 2] = point[5] / 255;
    });
    const next = new THREE.BufferGeometry();
    next.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    next.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    return next;
  }, [points]);

  useEffect(() => () => geometry.dispose(), [geometry]);

  return (
    <points geometry={geometry} frustumCulled={false}>
      <pointsMaterial size={0.07} vertexColors sizeAttenuation />
    </points>
  );
}

function Markers({ markers }: { markers: Marker[] }) {
  const { bundleFor, lang } = useAppData();
  const classes = bundleFor(lang).classes;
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
    <>
      <points geometry={geometry} frustumCulled={false}>
        <pointsMaterial size={0.22} color="#fbbf24" sizeAttenuation />
      </points>
      {markers.slice(0, 40).map((marker) => (
        <MapLabel
          key={marker.id}
          position={[marker.x, marker.z + 0.5, -marker.y]}
          center
          distanceFactor={18}
          zIndexRange={[15, 0]}
        >
          <span className="marker-label">{classes[marker.class] ?? marker.class}</span>
        </MapLabel>
      ))}
    </>
  );
}

interface ControlsLike {
  target: THREE.Vector3;
  update: () => void;
}

function FitPreview({
  center,
  radius,
}: {
  center: [number, number, number];
  radius: number;
}) {
  const camera = useThree((state) => state.camera);
  const controls = useThree((state) => state.controls) as ControlsLike | null;
  const focusRef = useRef({ center, radius });
  focusRef.current = { center, radius };

  useEffect(() => {
    if (!controls) return;
    const focus = focusRef.current;
    camera.position.set(
      focus.center[0] + focus.radius,
      focus.center[1] + focus.radius,
      focus.center[2] + focus.radius,
    );
    controls.target.set(focus.center[0], focus.center[1], focus.center[2]);
    controls.update();
  }, [center, radius, controls, camera]);

  return null;
}

export function SubmissionPreview({
  points,
  markers,
}: {
  points: Point[];
  markers: Marker[];
}) {
  const { center, radius } = useMemo(() => {
    if (points.length === 0) {
      return { center: [0, 0.5, 0] as [number, number, number], radius: 8 };
    }
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const point of points) {
      minX = Math.min(minX, point[0]);
      maxX = Math.max(maxX, point[0]);
      minY = Math.min(minY, point[1]);
      maxY = Math.max(maxY, point[1]);
      minZ = Math.min(minZ, point[2]);
      maxZ = Math.max(maxZ, point[2]);
    }
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const cz = (minZ + maxZ) / 2;
    return {
      center: [cx, cz, -cy] as [number, number, number],
      radius: Math.max(4, Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) * 0.7),
    };
  }, [points]);

  return (
    <div className="submission-preview">
      <MapCanvas
        camera={{ position: [8, 8, 8], fov: 55, near: 0.05, far: 400 }}
        dpr={[1, 2]}
        gl={{ antialias: true }}
      >
        <color attach="background" args={["#26342d"]} />
        <ambientLight intensity={0.8} />
        <directionalLight position={[8, 16, 8]} intensity={1.1} />
        <gridHelper args={[48, 48, "#6b7f70", "#425549"]} />
        <Cloud points={points} />
        <Markers markers={markers} />
        <OrbitControls
          makeDefault
          enableDamping
          dampingFactor={0.08}
          maxPolarAngle={Math.PI / 2.02}
        />
        <FitPreview center={center} radius={radius} />
      </MapCanvas>
      {points.length === 0 ? (
        <div className="cloud-empty">
          <span>—</span>
        </div>
      ) : null}
    </div>
  );
}
