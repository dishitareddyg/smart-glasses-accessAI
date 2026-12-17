export const studyWidth = 960;
export const studyHeight = 730;

type Point = [number, number];
type Project = (x: number, y: number, height?: number) => Point;
type Wall = [number, number, number, number];

const rooms = [
  { box: [175, 167, 190, 127], color: "#e1ddcc" },
  { box: [378, 167, 186, 127], color: "#e7dfcc" },
  { box: [577, 167, 207, 127], color: "#d9dfd0" },
  { box: [175, 305, 159, 162], color: "#ded9c6" },
  { box: [348, 305, 264, 162], color: "#bdc9ae" },
  { box: [626, 305, 158, 162], color: "#d7dece" },
  { box: [175, 478, 190, 81], color: "#d9dfd0" },
  { box: [578, 478, 206, 81], color: "#e1ddcc" },
] as const;

const walls: Wall[] = [
  [167, 159, 792, 159], [167, 159, 167, 567], [792, 159, 792, 567],
  [167, 567, 433, 567], [527, 567, 792, 567],
  [371, 159, 371, 288], [571, 159, 571, 288],
  [167, 299, 245, 299], [292, 299, 448, 299], [507, 299, 674, 299],
  [720, 299, 792, 299], [341, 299, 341, 371], [341, 422, 341, 473],
  [619, 299, 619, 370], [619, 421, 619, 473],
  [167, 473, 241, 473], [288, 473, 430, 473], [528, 473, 671, 473],
  [720, 473, 792, 473], [372, 473, 372, 567], [570, 473, 570, 567],
];

const trees: Point[] = [
  [84, 198], [87, 266], [80, 465], [118, 500], [850, 197], [862, 384],
  [872, 466], [392, 348], [569, 354], [417, 417], [549, 426],
];

const walk: Point[] = [
  [480, 624], [480, 508], [555, 438], [556, 347],
  [479, 326], [404, 363], [396, 424], [480, 490],
];

let walkLength = 0;
const walkSegments = walk.slice(1).map(([x, y], index) => {
  const [fromX, fromY] = walk[index];
  const start = walkLength;
  const dx = x - fromX;
  const dy = y - fromY;
  const length = Math.hypot(dx, dy);
  walkLength += length;
  return { fromX, fromY, dx, dy, length, start };
});

function walkPosition(progress: number) {
  const distance = progress * walkLength;
  const segment = walkSegments.find(({ start, length }) => distance <= start + length)
    ?? walkSegments[walkSegments.length - 1];
  const fraction = (distance - segment.start) / segment.length;
  return {
    x: segment.fromX + segment.dx * fraction,
    y: segment.fromY + segment.dy * fraction,
    direction: segment.dx < 0 ? -1 : 1,
  };
}

const scanDots = walls.flatMap(([x1, y1, x2, y2], wallIndex) => {
  const steps = Math.ceil(Math.hypot(x2 - x1, y2 - y1) / 16);
  return Array.from({ length: steps + 1 }, (_, index) => {
    const x = x1 + (x2 - x1) * index / steps;
    const y = y1 + (y2 - y1) * index / steps;
    const seed = wallIndex * 13 + index;
    let nearestDistance = Infinity;
    let detectedAt = 0;
    for (const segment of walkSegments) {
      const offsetX = x - segment.fromX;
      const offsetY = y - segment.fromY;
      const fraction = Math.max(0, Math.min(1,
        (offsetX * segment.dx + offsetY * segment.dy) / segment.length ** 2));
      const distance = Math.hypot(offsetX - fraction * segment.dx, offsetY - fraction * segment.dy);
      if (distance < nearestDistance) {
        nearestDistance = distance;
        detectedAt = (segment.start + fraction * segment.length) / walkLength;
      }
    }
    return {
      x, y,
      driftX: Math.sin(seed * 9.8) * 9,
      driftY: Math.cos(seed * 7.3) * 9,
      detectedAt: 0.07 + detectedAt * 0.49 + Math.min(nearestDistance / 260, 1) * 0.12,
    };
  });
});

function circle(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number, fill: string) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
}

function drawWearer(ctx: CanvasRenderingContext2D, progress: number, opacity: number) {
  const { x, y, direction } = walkPosition(progress);
  const stride = Math.sin(progress * Math.PI * 18);
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(direction, 1);
  ctx.globalAlpha = opacity;

  ctx.beginPath();
  ctx.ellipse(0, 2, 22, 6, 0, 0, Math.PI * 2);
  ctx.fillStyle = "#33473b30";
  ctx.fill();

  ctx.lineCap = "round";
  ctx.lineWidth = 6;
  ctx.strokeStyle = "#33473b";
  ctx.beginPath();
  ctx.moveTo(-6, -25);
  ctx.lineTo(-10 + stride * 5, -13);
  ctx.lineTo(-9 + stride * 13, -2);
  ctx.moveTo(5, -25);
  ctx.lineTo(8 - stride * 6, -13);
  ctx.lineTo(10 - stride * 13, -2);
  ctx.stroke();

  ctx.translate(0, Math.abs(stride) * -3);
  ctx.beginPath();
  ctx.roundRect(-13, -54, 26, 32, 8);
  ctx.fillStyle = "#9a5745";
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(-10, -46);
  ctx.lineTo(-17 - stride * 5, -30);
  ctx.moveTo(10, -47);
  ctx.lineTo(18 + stride * 5, -33);
  ctx.strokeStyle = "#ad6a51";
  ctx.stroke();

  circle(ctx, 2, -64, 15, "#29372e");
  circle(ctx, 4, -62, 12, "#dbac89");
  ctx.fillStyle = "#29372e";
  ctx.beginPath();
  ctx.roundRect(-10, -69, 15, 6, 3);
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = "#f5edda";
  ctx.beginPath();
  ctx.roundRect(-3, -66, 9, 7, 2);
  ctx.roundRect(8, -66, 9, 7, 2);
  ctx.moveTo(6, -63);
  ctx.lineTo(8, -63);
  ctx.stroke();
  ctx.restore();
}

export function drawFloorSurvey(ctx: CanvasRenderingContext2D, progress: number) {
  const walkProgress = Math.min(progress / 0.72, 1);
  const resolve = Math.max(0, (progress - 0.68) / 0.32);
  const fade = resolve * resolve * (3 - 2 * resolve);
  ctx.clearRect(0, 0, studyWidth, studyHeight);
  ctx.save();
  ctx.globalAlpha = 1 - fade;
  ctx.fillStyle = "#f3eee1";
  ctx.fillRect(0, 0, studyWidth, studyHeight);
  ctx.strokeStyle = "#e1dac9";
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let step = 14; step < studyWidth; step += 28) {
    ctx.moveTo(step, 0);
    ctx.lineTo(step, studyHeight);
    ctx.moveTo(0, step);
    ctx.lineTo(studyWidth, step);
  }
  ctx.stroke();

  for (let time = 0; time < walkProgress; time += 0.028) {
    const { x, y } = walkPosition(time);
    circle(ctx, x, y, 3, "#a65d47");
  }
  const wearer = walkPosition(walkProgress);
  const scanRadius = 31 + (walkProgress * 5 % 1) * 99;
  ctx.strokeStyle = "#6a866773";
  ctx.beginPath();
  ctx.arc(wearer.x, wearer.y, scanRadius, 0, Math.PI * 2);
  ctx.stroke();

  for (const dot of scanDots) {
    if (progress < dot.detectedAt) continue;
    const age = Math.min((progress - dot.detectedAt) * 28, 1);
    const spread = 1 - fade;
    const x = dot.x + dot.driftX * spread;
    const y = dot.y + dot.driftY * spread;
    circle(ctx, x, y, (2.8 + fade * 2.3) * age, "#4d6957");
  }
  drawWearer(ctx, walkProgress, 1 - fade);
  ctx.restore();
}

function polygon(ctx: CanvasRenderingContext2D, points: Point[], fill: string, stroke?: string) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

export function drawFloorStudy(
  ctx: CanvasRenderingContext2D,
  mode: "plan" | "model" | "lens",
  focus: Point = [studyWidth / 2, studyHeight / 2],
) {
  const isModel = mode !== "plan";
  const centerY = focus[1] + (mode === "model" ? 35 : 0);
  const project: Project = isModel
    ? (x, y, height = 0) => {
        const dx = x - focus[0];
        const dy = y - focus[1];
        return [focus[0] + dx * 0.92 - dy * 0.42, centerY + dx * 0.22 + dy * 0.65 - height];
      }
    : (x, y) => [x, y];
  const box = (x: number, y: number, w: number, h: number, height = 0) => [
    project(x, y, height), project(x + w, y, height),
    project(x + w, y + h, height), project(x, y + h, height),
  ];
  const line = (points: Point[], color: string, width = 1) => {
    ctx.beginPath();
    ctx.moveTo(...points[0]);
    for (const point of points.slice(1)) ctx.lineTo(...point);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  };

  ctx.fillStyle = isModel ? "#263b32" : "#f3eee1";
  ctx.fillRect(0, 0, studyWidth, studyHeight);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  const gridColor = isModel ? "#40564a" : "#e1dac9";
  for (let n = -440; n <= 1440; n += 28) {
    line([project(n, -440), project(n, 1160)], gridColor);
    line([project(-440, n), project(1440, n)], gridColor);
  }

  if (isModel) {
    polygon(ctx, box(144, 135, 671, 457, -13), "#708675", "#b4c2b1");
  }
  polygon(ctx, box(144, 135, 671, 457), isModel ? "#c0bbab" : "#ebe4d4", "#878f7c");
  for (const { box: [x, y, w, h], color } of rooms) {
    polygon(ctx, box(x, y, w, h), color, "#98a18d");
  }
  polygon(ctx, box(447, 539, 66, 88), "#d7c4a7", "#8e826b");
  for (let y = 540; y < 627; y += 11) {
    line([project(447, y), project(513, y)], "#9c886c");
  }

  ctx.setLineDash([9, 8]);
  line([[480, 651], [480, 495], [480, 390], [706, 390], [706, 244]]
    .map(([x, y]) => project(x, y, 1)), "#995744", 3);
  ctx.setLineDash([]);

  const wallHeight = 49;
  const orderedWalls = isModel
    ? [...walls].sort(([x1, y1, x2, y2], [a1, b1, a2, b2]) =>
        project((x1 + x2) / 2, (y1 + y2) / 2)[1] -
        project((a1 + a2) / 2, (b1 + b2) / 2)[1])
    : walls;
  for (const [x1, y1, x2, y2] of orderedWalls) {
    if (!isModel) {
      line([project(x1, y1), project(x2, y2)], "#48564a", 6);
      continue;
    }
    const foot = [project(x1, y1), project(x2, y2)];
    const top = [project(x1, y1, wallHeight), project(x2, y2, wallHeight)];
    polygon(ctx, [...foot, top[1], top[0]], y1 === y2 ? "#a6aa96" : "#d8d1bc", "#7c8b79");
    line(top, "#f2ebd6", 3);
  }

  for (const [x, y] of trees) {
    if (isModel) line([project(x, y), project(x, y, 24)], "#606b4f", 3);
    const [tx, ty] = project(x, y, isModel ? 24 : 0);
    ctx.beginPath();
    ctx.ellipse(tx, ty, 12, isModel ? 10 : 12, 0, 0, Math.PI * 2);
    ctx.fillStyle = isModel ? "#92a680" : "#c9d1b8";
    ctx.fill();
    ctx.strokeStyle = isModel ? "#e0e8cc" : "#74856b";
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  const [left, right, top, bottom] = [42, studyWidth - 42, 43, studyHeight - 43];
  const ink = isModel ? "#dbe4d7" : "#60725f";
  ctx.strokeStyle = ink;
  ctx.lineWidth = 1;
  ctx.strokeRect(left, top, right - left, bottom - top);
  for (const [x, y] of [[left, top], [right, top], [left, bottom], [right, bottom]]) {
    line([[x - 8, y], [x + 8, y]], ink);
    line([[x, y - 8], [x, y + 8]], ink);
  }
  line([[851, 101], [851, 72], [844, 80]], ink, 2);
  line([[851, 72], [858, 80]], ink, 2);
  line([[68, 656], [128, 656]], ink, 3);
  for (const x of [68, 98, 128]) line([[x, 651], [x, 661]], ink);
}
