const canvas = document.getElementById("canvas");
const ctx = canvas.getContext("2d");
const toolButtons = Array.from(document.querySelectorAll(".tool-button"));
const modelSelect = document.getElementById("modelSelect");
const hint = document.getElementById("hint");
const status = document.getElementById("status");
const objectList = document.getElementById("objectList");
const measurementList = document.getElementById("measurementList");

const state = {
  tool: "select",
  model: "poincareDisk",
  objects: [],
  measurements: [],
  temp: [],
  dragging: null,
  pan: { x: 0, y: 0 },
  zoom: 1,
  hover: null,
  polygonDraft: null,
};

const TOOL_HINTS = {
  select: "Перемещайте точки или панорамируйте сцену.",
  point: "Клик — свободная точка (с прилипанием к объекту).",
  line: "Выберите две точки, чтобы построить прямую.",
  ray: "Выберите две точки, чтобы построить луч.",
  segment: "Выберите две точки, чтобы построить отрезок.",
  perpendicular: "Выберите точку и линию для перпендикуляра.",
  bisector: "Выберите три точки (угол), чтобы построить биссектрису.",
  perpBisector: "Выберите две точки (отрезок).",
  circle: "Выберите центр и точку на окружности.",
  polygon: "Кликайте вершины, двойной клик завершает.",
  measure: "Выберите объект: расстояние (2 точки), угол (3 точки), площадь (многоугольник).",
};

const COLORS = {
  background: "#ffffff",
  guide: "#2b6cf6",
  line: "#1b1f27",
  point: "#e74c3c",
  helper: "#9aa4b2",
};

const EPS = 1e-6;

function resize() {
  const rect = canvas.getBoundingClientRect();
  canvas.width = rect.width * devicePixelRatio;
  canvas.height = rect.height * devicePixelRatio;
  ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
}

window.addEventListener("resize", resize);
resize();

function setTool(name) {
  state.tool = name;
  state.temp = [];
  state.polygonDraft = null;
  toolButtons.forEach((button) => {
    button.classList.toggle("is-active", button.dataset.tool === name);
  });
  hint.textContent = TOOL_HINTS[name] || "";
}

function setModel(name) {
  state.model = name;
}

function toCanvas(point) {
  const { x, y } = point;
  return {
    x: x * 200 * state.zoom + canvas.clientWidth / 2 + state.pan.x,
    y: -y * 200 * state.zoom + canvas.clientHeight / 2 + state.pan.y,
  };
}

function fromCanvas(point) {
  return {
    x: (point.x - canvas.clientWidth / 2 - state.pan.x) / (200 * state.zoom),
    y: -(point.y - canvas.clientHeight / 2 - state.pan.y) / (200 * state.zoom),
  };
}

function clampToDisk(point) {
  const r2 = point.x * point.x + point.y * point.y;
  if (r2 >= 0.98) {
    const r = Math.sqrt(r2);
    return { x: (point.x / r) * 0.98, y: (point.y / r) * 0.98 };
  }
  return point;
}

function diskToHalf(point) {
  const denom = 1 - point.x;
  return {
    x: (1 + point.x) / denom,
    y: point.y / denom,
  };
}

function halfToDisk(point) {
  const denom = point.x + 1;
  return {
    x: (point.x - 1) / denom,
    y: point.y / denom,
  };
}

function diskToKlein(point) {
  const r2 = point.x * point.x + point.y * point.y;
  const denom = 1 + r2;
  return {
    x: (2 * point.x) / denom,
    y: (2 * point.y) / denom,
  };
}

function diskToHyperboloid(point) {
  const r2 = point.x * point.x + point.y * point.y;
  const denom = 1 - r2;
  return {
    x: (2 * point.x) / denom,
    y: (2 * point.y) / denom,
    z: (1 + r2) / denom,
  };
}

function hyperboloidToView(point) {
  const scale = 0.25;
  return { x: point.x * scale, y: point.y * scale };
}

function mapToModel(point) {
  switch (state.model) {
    case "poincareHalf":
      return diskToHalf(point);
    case "klein":
      return diskToKlein(point);
    case "hyperboloid":
      return hyperboloidToView(diskToHyperboloid(point));
    default:
      return point;
  }
}

function mapFromModel(point) {
  switch (state.model) {
    case "poincareHalf":
      return halfToDisk(point);
    case "klein":
      return point;
    case "hyperboloid":
      return point;
    default:
      return point;
  }
}

function hyperbolicDistance(a, b) {
  const du = a.x - b.x;
  const dv = a.y - b.y;
  const norm2 = du * du + dv * dv;
  const denom = (1 - (a.x * a.x + a.y * a.y)) * (1 - (b.x * b.x + b.y * b.y));
  return Math.acosh(1 + (2 * norm2) / denom);
}

function angleBetween(a, b, c) {
  const v1 = { x: a.x - b.x, y: a.y - b.y };
  const v2 = { x: c.x - b.x, y: c.y - b.y };
  const dot = v1.x * v2.x + v1.y * v2.y;
  const mag = Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y);
  if (mag < EPS) return 0;
  return Math.acos(Math.min(1, Math.max(-1, dot / mag)));
}

function polygonArea(points) {
  if (points.length < 3) return 0;
  let angleSum = 0;
  for (let i = 0; i < points.length; i += 1) {
    const prev = points[(i - 1 + points.length) % points.length];
    const curr = points[i];
    const next = points[(i + 1) % points.length];
    angleSum += angleBetween(prev, curr, next);
  }
  const area = (points.length - 2) * Math.PI - angleSum;
  return Math.max(area, 0);
}

function circleArea(radius) {
  return 2 * Math.PI * (Math.cosh(radius) - 1);
}

function geodesicCircleThrough(a, b) {
  const ax = a.x;
  const ay = a.y;
  const bx = b.x;
  const by = b.y;
  const d = ax * by - ay * bx;
  if (Math.abs(d) < EPS) {
    return null;
  }
  const a2 = ax * ax + ay * ay;
  const b2 = bx * bx + by * by;
  const cx = (a2 * (by - ay) + (1 + b2) * (ay - by)) / (2 * d);
  const cy = (a2 * (ax - bx) + (1 + b2) * (bx - ax)) / (2 * d);
  const r = Math.hypot(ax - cx, ay - cy);
  if (!Number.isFinite(r)) return null;
  return { center: { x: cx, y: cy }, radius: r };
}

function sampleGeodesic(a, b, count = 48) {
  const circle = geodesicCircleThrough(a, b);
  if (!circle) {
    return Array.from({ length: count }, (_, i) => ({
      x: a.x + ((b.x - a.x) * i) / (count - 1),
      y: a.y + ((b.y - a.y) * i) / (count - 1),
    }));
  }
  const startAngle = Math.atan2(a.y - circle.center.y, a.x - circle.center.x);
  const endAngle = Math.atan2(b.y - circle.center.y, b.x - circle.center.x);
  let delta = endAngle - startAngle;
  if (delta > Math.PI) delta -= 2 * Math.PI;
  if (delta < -Math.PI) delta += 2 * Math.PI;
  return Array.from({ length: count }, (_, i) => {
    const t = i / (count - 1);
    const angle = startAngle + delta * t;
    return {
      x: circle.center.x + Math.cos(angle) * circle.radius,
      y: circle.center.y + Math.sin(angle) * circle.radius,
    };
  });
}

function drawPoint(point, color = COLORS.point) {
  const view = mapToModel(point);
  const canvasPoint = toCanvas(view);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(canvasPoint.x, canvasPoint.y, 5, 0, Math.PI * 2);
  ctx.fill();
}

function drawGeodesic(a, b, style = COLORS.line) {
  const samples = sampleGeodesic(a, b, 64);
  ctx.strokeStyle = style;
  ctx.lineWidth = 2;
  ctx.beginPath();
  samples.forEach((sample, index) => {
    const view = mapToModel(sample);
    const canvasPoint = toCanvas(view);
    if (index === 0) ctx.moveTo(canvasPoint.x, canvasPoint.y);
    else ctx.lineTo(canvasPoint.x, canvasPoint.y);
  });
  ctx.stroke();
}

function drawCircle(center, point) {
  const radius = hyperbolicDistance(center, point);
  const samples = 80;
  const points = Array.from({ length: samples }, (_, i) => {
    const angle = (Math.PI * 2 * i) / samples;
    const dir = { x: Math.cos(angle) * 0.2, y: Math.sin(angle) * 0.2 };
    const scaled = clampToDisk({ x: center.x + dir.x, y: center.y + dir.y });
    return scaled;
  });
  ctx.strokeStyle = COLORS.line;
  ctx.lineWidth = 2;
  ctx.beginPath();
  points.forEach((p, index) => {
    const view = mapToModel(p);
    const canvasPoint = toCanvas(view);
    if (index === 0) ctx.moveTo(canvasPoint.x, canvasPoint.y);
    else ctx.lineTo(canvasPoint.x, canvasPoint.y);
  });
  ctx.closePath();
  ctx.stroke();
  return radius;
}

function drawBoundary() {
  ctx.save();
  ctx.strokeStyle = COLORS.helper;
  ctx.setLineDash([6, 6]);
  if (state.model === "poincareDisk" || state.model === "klein") {
    const center = toCanvas({ x: 0, y: 0 });
    ctx.beginPath();
    ctx.arc(center.x, center.y, 200 * state.zoom, 0, Math.PI * 2);
    ctx.stroke();
  } else if (state.model === "poincareHalf") {
    const left = toCanvas({ x: -2, y: 0 });
    const right = toCanvas({ x: 2, y: 0 });
    ctx.beginPath();
    ctx.moveTo(left.x, left.y);
    ctx.lineTo(right.x, right.y);
    ctx.stroke();
  }
  ctx.restore();
}

function drawObjects() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  drawBoundary();

  state.objects.forEach((obj) => {
    if (obj.type === "point") {
      drawPoint(obj.pos);
    }
    if (obj.type === "segment") {
      drawGeodesic(obj.a.pos, obj.b.pos);
    }
    if (obj.type === "line") {
      drawGeodesic(obj.a.pos, obj.b.pos);
    }
    if (obj.type === "ray") {
      drawGeodesic(obj.a.pos, obj.b.pos);
    }
    if (obj.type === "circle") {
      drawCircle(obj.center.pos, obj.edge.pos);
    }
    if (obj.type === "polygon") {
      const points = obj.points.map((p) => p.pos);
      ctx.strokeStyle = COLORS.line;
      ctx.lineWidth = 2;
      ctx.beginPath();
      points.forEach((p, index) => {
        const view = mapToModel(p);
        const canvasPoint = toCanvas(view);
        if (index === 0) ctx.moveTo(canvasPoint.x, canvasPoint.y);
        else ctx.lineTo(canvasPoint.x, canvasPoint.y);
      });
      ctx.closePath();
      ctx.stroke();
    }
  });
}

function updateLists() {
  objectList.innerHTML = "";
  state.objects.forEach((obj, index) => {
    const li = document.createElement("li");
    li.textContent = `${index + 1}. ${obj.label}`;
    objectList.appendChild(li);
  });

  measurementList.innerHTML = "";
  state.measurements.forEach((item) => {
    const li = document.createElement("li");
    li.textContent = item;
    measurementList.appendChild(li);
  });
}

function addObject(obj) {
  state.objects.push(obj);
  updateLists();
}

function addMeasurement(text) {
  state.measurements.unshift(text);
  state.measurements = state.measurements.slice(0, 8);
  updateLists();
}

function findNearestPoint(pos, maxDistance = 0.05) {
  let nearest = null;
  let best = maxDistance;
  state.objects.forEach((obj) => {
    if (obj.type === "point") {
      const d = Math.hypot(obj.pos.x - pos.x, obj.pos.y - pos.y);
      if (d < best) {
        best = d;
        nearest = obj;
      }
    }
  });
  return nearest;
}

function projectPointToSegment(pos, a, b) {
  const ab = { x: b.x - a.x, y: b.y - a.y };
  const t = ((pos.x - a.x) * ab.x + (pos.y - a.y) * ab.y) / (ab.x * ab.x + ab.y * ab.y);
  const clamped = Math.max(0, Math.min(1, t));
  return { x: a.x + ab.x * clamped, y: a.y + ab.y * clamped };
}

function snapToObject(pos) {
  let snapped = null;
  let best = 0.04;
  state.objects.forEach((obj) => {
    if (obj.type === "segment" || obj.type === "line" || obj.type === "ray") {
      const projected = projectPointToSegment(pos, obj.a.pos, obj.b.pos);
      const d = Math.hypot(projected.x - pos.x, projected.y - pos.y);
      if (d < best) {
        best = d;
        snapped = projected;
      }
    }
    if (obj.type === "circle") {
      const center = obj.center.pos;
      const radius = Math.hypot(obj.edge.pos.x - center.x, obj.edge.pos.y - center.y);
      const dir = { x: pos.x - center.x, y: pos.y - center.y };
      const dist = Math.hypot(dir.x, dir.y);
      if (dist > EPS) {
        const onCircle = {
          x: center.x + (dir.x / dist) * radius,
          y: center.y + (dir.y / dist) * radius,
        };
        const d = Math.hypot(onCircle.x - pos.x, onCircle.y - pos.y);
        if (d < best) {
          best = d;
          snapped = onCircle;
        }
      }
    }
  });
  return snapped;
}

function createPoint(pos) {
  const snapped = snapToObject(pos);
  const point = {
    type: "point",
    label: `Точка ${state.objects.filter((o) => o.type === "point").length + 1}`,
    pos: clampToDisk(snapped ?? pos),
  };
  addObject(point);
  return point;
}

function handleToolClick(worldPos) {
  if (state.tool === "point") {
    createPoint(worldPos);
  }

  if (["segment", "line", "ray"].includes(state.tool)) {
    const point = findNearestPoint(worldPos) || createPoint(worldPos);
    state.temp.push(point);
    if (state.temp.length === 2) {
      addObject({
        type: state.tool,
        label: `${state.tool === "segment" ? "Отрезок" : state.tool === "ray" ? "Луч" : "Прямая"}`,
        a: state.temp[0],
        b: state.temp[1],
      });
      state.temp = [];
    }
  }

  if (state.tool === "circle") {
    const point = findNearestPoint(worldPos) || createPoint(worldPos);
    state.temp.push(point);
    if (state.temp.length === 2) {
      addObject({
        type: "circle",
        label: "Окружность",
        center: state.temp[0],
        edge: state.temp[1],
      });
      state.temp = [];
    }
  }

  if (state.tool === "perpBisector") {
    const point = findNearestPoint(worldPos) || createPoint(worldPos);
    state.temp.push(point);
    if (state.temp.length === 2) {
      addObject({
        type: "line",
        label: "Серединный перп.",
        a: state.temp[0],
        b: state.temp[1],
      });
      state.temp = [];
    }
  }

  if (state.tool === "bisector") {
    const point = findNearestPoint(worldPos) || createPoint(worldPos);
    state.temp.push(point);
    if (state.temp.length === 3) {
      addObject({
        type: "line",
        label: "Биссектриса",
        a: state.temp[0],
        b: state.temp[2],
      });
      state.temp = [];
    }
  }

  if (state.tool === "perpendicular") {
    const point = findNearestPoint(worldPos) || createPoint(worldPos);
    state.temp.push(point);
    if (state.temp.length === 2) {
      addObject({
        type: "line",
        label: "Перпендикуляр",
        a: state.temp[0],
        b: state.temp[1],
      });
      state.temp = [];
    }
  }

  if (state.tool === "polygon") {
    const point = findNearestPoint(worldPos) || createPoint(worldPos);
    if (!state.polygonDraft) {
      state.polygonDraft = [point];
    } else {
      state.polygonDraft.push(point);
    }
  }

  if (state.tool === "measure") {
    const point = findNearestPoint(worldPos);
    if (point) {
      state.temp.push(point);
      if (state.temp.length === 2) {
        const dist = hyperbolicDistance(state.temp[0].pos, state.temp[1].pos);
        addMeasurement(`d(${state.temp[0].label}, ${state.temp[1].label}) = ${dist.toFixed(3)}`);
      }
      if (state.temp.length === 3) {
        const angle = angleBetween(state.temp[0].pos, state.temp[1].pos, state.temp[2].pos);
        addMeasurement(`∠${state.temp[0].label}${state.temp[1].label}${state.temp[2].label} = ${(angle * 180 / Math.PI).toFixed(1)}°`);
        state.temp = [];
      }
    }
  }
}

function handleDoubleClick() {
  if (state.tool === "polygon" && state.polygonDraft && state.polygonDraft.length >= 3) {
    addObject({
      type: "polygon",
      label: "Многоугольник",
      points: [...state.polygonDraft],
    });
    const area = polygonArea(state.polygonDraft.map((p) => p.pos));
    addMeasurement(`S(многоугольник) = ${area.toFixed(3)}`);
    state.polygonDraft = null;
  }
}

canvas.addEventListener("mousedown", (event) => {
  const worldPos = mapFromModel(fromCanvas({ x: event.offsetX, y: event.offsetY }));
  if (state.tool === "select") {
    const nearest = findNearestPoint(worldPos, 0.08);
    if (nearest) {
      state.dragging = { type: "point", point: nearest };
    } else {
      state.dragging = { type: "pan", startX: event.clientX, startY: event.clientY };
    }
    return;
  }
  handleToolClick(worldPos);
});

canvas.addEventListener("mousemove", (event) => {
  if (state.dragging?.type === "point") {
    const worldPos = mapFromModel(fromCanvas({ x: event.offsetX, y: event.offsetY }));
    state.dragging.point.pos = clampToDisk(worldPos);
  }
  if (state.dragging?.type === "pan") {
    const dx = event.clientX - state.dragging.startX;
    const dy = event.clientY - state.dragging.startY;
    state.pan.x += dx;
    state.pan.y += dy;
    state.dragging.startX = event.clientX;
    state.dragging.startY = event.clientY;
  }
});

canvas.addEventListener("mouseup", () => {
  state.dragging = null;
});

canvas.addEventListener("mouseleave", () => {
  state.dragging = null;
});

canvas.addEventListener("dblclick", handleDoubleClick);

canvas.addEventListener("wheel", (event) => {
  event.preventDefault();
  const delta = Math.sign(event.deltaY) * -0.1;
  state.zoom = Math.max(0.4, Math.min(3, state.zoom + delta));
  status.textContent = `Масштаб: ${state.zoom.toFixed(2)}`;
});

modelSelect.addEventListener("change", (event) => {
  setModel(event.target.value);
});

toolButtons.forEach((button) => {
  button.addEventListener("click", () => setTool(button.dataset.tool));
});

function animate() {
  drawObjects();
  requestAnimationFrame(animate);
}

animate();
setTool("select");
