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
