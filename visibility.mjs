import { ui, distance, factor } from "./layers.mjs";
import { local, reference } from "./geometry.mjs";
import calibration from "./calibration.json" with { type: "json" };
const $ = (id) => document.getElementById(id),
  R = 6371000,
  rad = Math.PI / 180;
let key,
  groups = [],
  dip = 0;
export function terrain(c, ridge) {
  const k = [c.lat, c.lon, c.height, ridge.length].join(",");
  if (key === k) {
    return;
  }
  key = k;
  dip = Math.acos(R / (R + Math.max(0, c.height)));
  groups = [calibration.foothills, ridge].map((points) =>
    points.map((pt) => {
      const [e, n, u] = local(c, ...pt),
        d = Math.hypot(e, n);
      return { angle: Math.atan2(e, n) / rad, d, a: Math.atan2(u, d) };
    }),
  );
}
export function minimum(c, d, bearing) {
  return minimumAtDistance(c.height, d, dip, nearestTerrain(groups, bearing));
}
function minimumAtDistance(height, d, horizonDip, terrainPoints) {
  const earth = R * (1 / Math.cos(Math.max(0, d / R - horizonDip)) - 1);
  let land = earth;
  for (const near of terrainPoints) {
    if (near && near.d < d) {
      const h =
        ((R + height) * Math.cos(near.a)) / Math.cos(near.a + d / R) - R;
      land = Math.max(land, h);
    }
  }
  return { earth: earth / 0.3048, land: land / 0.3048 };
}
// Filter each flight at its own azimuth. The chart cursor never controls eligibility.
export function passesVisibility(c, plane, settings) {
  return visibilityReason(c, plane, settings) === null;
}
export function visibilityReason(c, plane, settings) {
  const { dist, ft, bearing, beyond } = plane;
  if (![dist, ft, bearing].every(Number.isFinite) || dist < 0) {
    return "Invalid geometry";
  }
  if (dist > settings.range) {
    return "Outside range";
  }
  if (ft < settings.minAlt) {
    return "Below minimum altitude";
  }
  if (ft > settings.maxAlt) {
    return "Above maximum altitude";
  }
  if (settings.side !== "both" && (settings.side === "far") !== beyond) {
    return "Filtered by Summit side";
  }
  const { earth, land } = minimum(c, dist * 1852, bearing);
  if (settings.blockEarth && ft < earth) {
    return "Below Earth horizon";
  }
  if (settings.blockLand && land > earth && ft < land) {
    return "Blocked by terrain";
  }
  return null;
}
export function horizon(c, ctx, w, h) {
  if (!ui.horizon) {
    return;
  }
  ctx.save();
  for (const [angle, name, color] of [
    [0, "Level 0°", "#a9e6ff"],
    [-dip / rad, "Sea horizon −" + (dip / rad).toFixed(2) + "°", "#ffa775"],
  ]) {
    ctx.strokeStyle = color;
    ctx.setLineDash(angle === 0 ? [9, 5] : []);
    ctx.lineWidth = 1.7;
    ctx.beginPath();
    let previous = false,
      anchor;
    for (let a = -89; a <= 89; a += 0.25) {
      const p = reference(c, [c.heading + a, angle], w, h);
      if (p.visible) {
        if (previous) {
          ctx.lineTo(p.x, p.y);
        } else {
          ctx.moveTo(p.x, p.y);
        }
        if (p.x > 10 && !anchor) {
          anchor = p;
        }
      }
      previous = p.visible;
    }
    ctx.stroke();
    if (anchor) {
      ctx.font = "600 " + ui.camSize + "px Segoe UI";
      const y = anchor.y + (angle === 0 ? -10 : 17);
      ctx.fillStyle = "#0c1626e0";
      ctx.fillRect(
        anchor.x,
        y - ui.camSize,
        ctx.measureText(name).width + 12,
        ui.camSize + 6,
      );
      ctx.fillStyle = color;
      ctx.fillText(name, anchor.x + 5, y);
    }
  }
  ctx.restore();
}
// Vertical section in the observer's tangent plane. Lengths are in feet.
export function earthSection(height, meters) {
  const angle = meters / R;
  const horizonDip = Math.acos(R / (R + Math.max(0, height)));
  const ground = (R * (Math.cos(angle) - 1)) / 0.3048;
  const sight = (height - R * Math.sin(angle) * Math.tan(horizonDip)) / 0.3048;
  return { ground, sight };
}
function nearestTerrain(samples, bearing) {
  return samples.map((group) =>
    group.reduce(
      (best, p) =>
        Math.abs(p.angle - bearing) <
        (best ? Math.abs(best.angle - bearing) : 0.16)
          ? p
          : best,
      null,
    ),
  );
}
let dots = [];
export function chart(c, planes, target, ray) {
  const bearing = target?.bearing ?? ray?.angle ?? c.heading;
  const d =
    target?.dist ??
    Math.min(ui.range, Math.max(0, +$("inspect").value / factor()));
  if (target || +$("inspect").value > d * factor() + 0.05) {
    $("inspect").value = (d * factor()).toFixed(1);
  }
  $("profileBearing").textContent =
    (target?.name ?? (ray ? "Line " + ray.index : "Camera")) +
    " · " +
    bearing.toFixed(2) +
    "° T";
  dots = [];
  const canvas = $("plot"),
    w = canvas.clientWidth,
    h = canvas.clientHeight;
  if (!w) {
    return;
  }
  const ctx = canvas.getContext("2d");
  canvas.width = w * 2;
  canvas.height = h * 2;
  ctx.scale(2, 2);
  const left = 61,
    right = w - 26,
    width = right - left;
  const x = (nm) => left + (nm / ui.range) * width;
  const mainBottom = h * 0.55;
  const terrainPoints = nearestTerrain(groups, bearing);
  const cutoff = (meters) =>
    minimumAtDistance(c.height, meters, dip, terrainPoints);
  const floor = cutoff(ui.range * 1852);
  const top =
    Math.ceil(Math.max(ui.maxAlt, 10000, floor.land * 1.05) / 10000) * 10000;
  const y = (ft) => mainBottom - ((mainBottom - 24) * ft) / top;
  const gold = "#ffbf69",
    blue = "#66c8ff",
    muted = "#adc1d0";
  function line(x0, y0, x1, y1, color, pattern = []) {
    ctx.beginPath();
    ctx.setLineDash(pattern);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
    ctx.setLineDash([]);
  }
  function label(text, px, py, color = muted, align = "left") {
    ctx.font = "12px Segoe UI";
    ctx.textAlign = align;
    ctx.fillStyle = color;
    ctx.fillText(text, px, py);
  }
  const steps = w < 520 ? 4 : 8;
  for (let i = 0; i <= steps; i++) {
    const dNm = (i * ui.range) / steps;
    line(x(dNm), 24, x(dNm), h - 28, "#263947");
    label(
      (dNm * factor()).toFixed(ui.range < 10 ? 1 : 0) +
        (i === steps ? " " + ui.units : ""),
      x(dNm),
      h - 7,
      muted,
      "center",
    );
  }
  for (let i = 0; i <= 4; i++) {
    const ft = (i * top) / 4;
    line(left, y(ft), right, y(ft), "#304353");
    label(ft / 1000 + "k", left - 10, y(ft) + 4, muted, "right");
  }
  label("ft MSL", left - 10, 12, muted, "right");
  const samples = Array.from({ length: 321 }, (_, i) => {
    const nm = (i * ui.range) / 320;
    return {
      px: x(nm),
      ...cutoff(nm * 1852),
      ...earthSection(c.height, nm * 1852),
    };
  });
  function area(field, project, bottom, color) {
    const gradient = ctx.createLinearGradient(
      0,
      project(samples.at(-1)[field]),
      0,
      bottom,
    );
    gradient.addColorStop(0, color + "55");
    gradient.addColorStop(1, color + "14");
    ctx.beginPath();
    for (const p of samples) {
      ctx.lineTo(p.px, project(p[field]));
    }
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = color;
    ctx.stroke();
    ctx.lineTo(right, bottom);
    ctx.lineTo(left, bottom);
    ctx.closePath();
    ctx.fillStyle = gradient;
    ctx.fill();
  }
  area("land", y, mainBottom, gold);
  area("earth", y, mainBottom, blue);

  let lastLabel = -1000;
  terrainPoints.forEach((point, i) => {
    if (!point || point.d >= ui.range * 1852) {
      return;
    }
    const px = x(point.d / 1852),
      py = y(cutoff(point.d + 1).land);
    line(px, py, px, mainBottom, gold);
    const title =
      (i ? "Ridge" : "Foothills") + " · " + distance(point.d / 1852);
    const tx = Math.min(right - 117, px + 6);
    if (tx > lastLabel + 118) {
      label(title, tx, py - 9, gold);
      lastLabel = tx;
    }
  });
  const lower = mainBottom + 42,
    base = h - 29;
  const first = samples[0],
    end = samples.at(-1);
  const auto = (base - lower - 20) / Math.max(1, first.sight - end.ground);
  const natural = (width * 0.3048) / (ui.range * 1852);
  const zoom =
    ui.earthScale === "auto" ? auto : natural * parseFloat(ui.earthScale);
  const z = (ft) => lower + 9 + (first.sight - ft) * zoom;
  label(
    "Earth curvature  ·  " + (zoom / natural).toFixed(1) + "× vertical",
    left,
    lower - 17,
    blue,
  );
  ctx.save();
  ctx.beginPath();
  ctx.rect(left, lower - 3, width, base - lower + 4);
  ctx.clip();
  area("ground", z, base, blue);
  line(left, z(first.sight), right, z(end.sight), "#f5fcff", [6, 4]);
  const horizonNm = (R * dip) / 1852;
  if (horizonNm <= ui.range) {
    const hx = x(horizonNm),
      hy = z(earthSection(c.height, R * dip).ground);
    line(hx, lower, hx, base, "#82d6f5", [3, 3]);
    ctx.beginPath();
    ctx.arc(hx, hy, 4, 0, 2 * Math.PI);
    ctx.fillStyle = blue;
    ctx.fill();
    label(
      "Horizon · " + distance(horizonNm),
      Math.min(right - 113, hx + 7),
      Math.min(base - 12, hy + 23),
      blue,
    );
  }
  const at = earthSection(c.height, d * 1852);
  if (d > horizonNm) {
    ctx.fillStyle = "#7acfff";
    ctx.fillRect(x(d) - 2, z(at.sight), 4, z(at.ground) - z(at.sight));
  }
  ctx.restore();
  if (w > 540) {
    label("– –  Line of sight", right, lower - 17, "#eef6ff", "right");
  }
  line(left, base, right, base, "#385366");
  line(x(d), 18, x(d), base, "#f9fdff99", [3, 4]);
  for (const p of planes) {
    const dot = { x: x(p.dist), y: y(p.ft), id: p.id };
    dots.push(dot);
    ctx.beginPath();
    ctx.arc(dot.x, dot.y, p === target ? 6 : 4, 0, 2 * Math.PI);
    ctx.fillStyle = p.visible || p === target ? p.color : "#8398ac";
    ctx.fill();
    ctx.strokeStyle = p === target ? "white" : "#17222d";
    ctx.stroke();
  }
  const v = cutoff(d * 1852);
  $("earthSummary").textContent =
    "Sea horizon " +
    distance((R * dip) / 1852) +
    " · Camera " +
    Math.round(c.height / 0.3048) +
    " ft";
  $("reading").textContent =
    "Earth " +
    Math.round(v.earth).toLocaleString() +
    " ft · Terrain " +
    Math.round(v.land).toLocaleString() +
    " ft MSL";
}
export function setupChart(select) {
  $("inspect").oninput = () => select(null);
  $("plot").onclick = (e) => {
    const hit = dots.find(
      (p) => Math.hypot(p.x - e.offsetX, p.y - e.offsetY) < 10,
    );
    if (hit) {
      select(hit.id);
      return;
    }
    $("inspect").value = (
      Math.max(
        0,
        Math.min(1, (e.offsetX - 61) / ($("plot").clientWidth - 87)),
      ) *
      ui.range *
      factor()
    ).toFixed(1);
    select(null);
  };
}
