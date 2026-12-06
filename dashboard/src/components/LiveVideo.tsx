import { useEffect, useRef } from "react";
import { useAppData } from "../lib/appdata";
import type { UserLive } from "../lib/dashboard";
import type { Bucket, Detection, Language } from "../types";

const BUCKET_COLOURS: Record<Bucket, string> = {
  very_close: "#ef4444",
  about_2m: "#f59e0b",
  far: "#22c55e",
};

function draw(
  canvas: HTMLCanvasElement,
  bitmap: ImageBitmap,
  detections: Detection[],
  zoneLeft: number,
  zoneRight: number,
): void {
  const width = bitmap.width;
  const height = bitmap.height;
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;

  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  ctx.clearRect(0, 0, width, height);
  ctx.drawImage(bitmap, 0, 0, width, height);

  // 20 / 60 / 20 zones: the middle band is the guidance zone.
  const leftPx = Math.round(width * zoneLeft);
  const rightPx = Math.round(width * zoneRight);

  ctx.fillStyle = "rgba(239, 68, 68, 0.10)";
  ctx.fillRect(0, 0, leftPx, height);
  ctx.fillRect(rightPx, 0, width - rightPx, height);
  ctx.fillStyle = "rgba(34, 197, 94, 0.06)";
  ctx.fillRect(leftPx, 0, rightPx - leftPx, height);

  const lineWidth = Math.max(2, Math.round(width / 320));
  ctx.lineWidth = lineWidth;
  ctx.strokeStyle = "rgba(255, 255, 255, 0.75)";
  ctx.setLineDash([lineWidth * 4, lineWidth * 4]);
  for (const x of [leftPx, rightPx]) {
    ctx.beginPath();
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, height);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  const fontSize = Math.max(12, Math.round(width / 42));
  ctx.font = `600 ${fontSize}px "Segoe UI", system-ui, sans-serif`;
  ctx.textBaseline = "top";

  for (const det of detections) {
    const [x1, y1, x2, y2] = det.box;
    const colour = BUCKET_COLOURS[det.bucket] ?? "#38bdf8";
    const bx = Math.max(0, Math.min(x1, width));
    const by = Math.max(0, Math.min(y1, height));
    const bw = Math.max(1, Math.min(x2, width) - bx);
    const bh = Math.max(1, Math.min(y2, height) - by);

    ctx.lineWidth = Math.max(2, Math.round(width / 260));
    ctx.strokeStyle = colour;
    ctx.strokeRect(bx, by, bw, bh);

    const label = `${det.class}  ${det.distance_m.toFixed(1)}m`;
    const pad = Math.round(fontSize * 0.3);
    const textWidth = ctx.measureText(label).width;
    const labelHeight = fontSize + pad * 2;
    const labelY = by - labelHeight >= 0 ? by - labelHeight : by;

    ctx.fillStyle = colour;
    ctx.fillRect(bx, labelY, textWidth + pad * 2, labelHeight);
    ctx.fillStyle = "#0b1020";
    ctx.fillText(label, bx + pad, labelY + pad);
  }
}

export function LiveVideo({
  live,
  language,
}: {
  live: UserLive | undefined;
  language: Language;
}) {
  const { config, bundleFor, tf } = useAppData();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const renderSeq = useRef(0);

  const frame = live?.frame ?? null;
  const classNames = bundleFor(language).classes;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !frame) return;

    let cancelled = false;
    const seq = (renderSeq.current += 1);

    const localised: Detection[] = frame.header.detections.map((det) => ({
      ...det,
      class: classNames[det.class] ?? det.class,
    }));

    void createImageBitmap(frame.blob)
      .then((bitmap) => {
        if (cancelled || seq !== renderSeq.current) {
          bitmap.close();
          return;
        }
        draw(
          canvas,
          bitmap,
          localised,
          config.detect.zone_left,
          config.detect.zone_right,
        );
        bitmap.close();
      })
      .catch(() => {
        // A corrupted JPEG is ignored; the next frame replaces it.
      });

    return () => {
      cancelled = true;
    };
  }, [
    frame,
    classNames,
    config.detect.zone_left,
    config.detect.zone_right,
  ]);

  return (
    <div className="video-wrap">
      <canvas ref={canvasRef} className="video-canvas" />
      {!frame ? (
        <div className="video-empty">
          <span className="spinner" />
          <span>{tf(language, "ui.dashboard.waiting_video")}</span>
        </div>
      ) : null}
      <div className="video-legend">
        <span className="legend-item">
          <i style={{ background: BUCKET_COLOURS.very_close }} />
          {tf(language, "distance.very_close")}
        </span>
        <span className="legend-item">
          <i style={{ background: BUCKET_COLOURS.about_2m }} />
          {tf(language, "distance.about_2m")}
        </span>
        <span className="legend-item">
          <i style={{ background: BUCKET_COLOURS.far }} />
          {tf(language, "distance.far")}
        </span>
      </div>
    </div>
  );
}
