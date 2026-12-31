import { peaks, reference } from "./geometry.mjs";
const $ = (id) => document.getElementById(id);
const rad = Math.PI / 180;
import calibration from "./calibration.json" with { type: "json" };
const defaults = calibration.displayDefaults;
export const ui = structuredClone(defaults);
const field = (panel, key, name, lo, hi, step) => {
  const label = document.createElement("label"),
    el = document.createElement("input");
  el.dataset.key = key;
  if (lo === undefined) {
    el.type = "checkbox";
    label.append(el, " " + name);
  } else {
    Object.assign(el, { type: "number", min: lo, max: hi, step: step || 1 });
    label.append(name + " ", el);
  }
  $(panel).append(label);
};
export function initOptions(change) {
  for (const [id, items] of [
    [
      "camOptions",
      {
        camNames: "Landmark names",
        camHeight: "Elevation",
        camDist: "Landmark distance",
        camBearing: "True bearing",
        camFlight: "Callsign",
        camAlt: "Altitude",
        camAircraftDist: "Flight distance",
        camType: "Plane type",
        camRegistration: "Registration",
        camSpeed: "Speed",
      },
    ],
    [
      "geoOptions",
      {
        mapPeaks: "Peaks",
        mapPois: "Park sites",
        mapHills: "Foothills",
        mapNames: "Landmark names",
        mapHeight: "Elevation",
        mapDist: "Landmark distance",
        mapBearing: "True bearing",
        mapPlanes: "Aircraft",
        mapLabels: "Callsign",
        mapAlt: "Altitude",
        mapAircraftDist: "Flight distance",
        mapType: "Plane type",
        mapRegistration: "Registration",
        mapSpeed: "Speed",
        mapSector: "Camera sector",
      },
    ],
    [
      "skyOptions",
      {
        starNames: "Star names",
        skyAngles: "Sky angles",
        refract: "Sky refraction",
        prediction: "Predict motion",
      },
    ],
  ]) {
    for (const [k, name] of Object.entries(items)) {
      field(id, k, name);
    }
  }
  field("camOptions", "camSize", "Text px", 9, 22);
  field("camOptions", "opacity", "Label opacity %", 25, 100);
  field("geoOptions", "mapSize", "Text px", 9, 22);
  field("skyOptions", "mag", "Faintest magnitude", 0, 5.5, 0.1);
  field("skyOptions", "trailSeconds", "Trail seconds", 2, 120);
  peaks.forEach(([name], i) =>
    field("landOptions", "point" + i, i + 1 + " " + name),
  );
  for (const el of document.querySelectorAll("[data-key]")) {
    const key = el.dataset.key;
    el.addEventListener(el.type === "range" ? "input" : "change", () => {
      if (key.startsWith("point")) {
        const i = +key.slice(5);
        ui.disabled = ui.disabled.filter((j) => j !== i);
        if (!el.checked) {
          ui.disabled.push(i);
        }
      } else if (el.type === "checkbox") {
        ui[key] = el.checked;
      } else if (el.tagName === "SELECT") {
        const nm = +$("inspect").value / factor();
        ui[key] = el.value;
        if (key === "units") {
          $("inspect").value = (nm * factor()).toFixed(1);
        }
      } else {
        if (!el.value || !Number.isFinite(+el.value)) {
          return sync();
        }
        ui[key] = Math.max(+el.min, Math.min(+el.max, +el.value));
        if (ui.minAlt > ui.maxAlt) {
          if (key === "maxAlt") {
            ui.minAlt = ui.maxAlt;
          } else {
            ui.maxAlt = ui.minAlt;
          }
        }
      }
      sync();
      change();
    });
  }
}
export function restore(settings) {
  Object.assign(ui, structuredClone(defaults), structuredClone(settings || {}));

  sync();
}
export function distance(nm) {
  return (nm * factor()).toFixed(1) + " " + ui.units;
}
export function factor() {
  return { nm: 1, mi: 1.150779448, km: 1.852 }[ui.units];
}
function sync() {
  for (const el of document.querySelectorAll("[data-key]")) {
    const k = el.dataset.key;
    if (k.startsWith("point")) {
      el.checked = !ui.disabled.includes(+k.slice(5));
    } else if (el.type === "checkbox") {
      el.checked = ui[k];
    } else {
      el.value = ui[k];
    }
  }
  $("fullOption").hidden = !ui.trails;
  $("fillOption").hidden = !ui.level;
  $("legend").hidden = !ui.depth;
  $("limitText").textContent = distance(ui.range);
  $("skyBar").hidden = !ui.stars && !ui.sunMoon;
  $("inspect").max = ui.range * factor();
  $("inspect").value = Math.min(
    +$("inspect").value,
    ui.range * factor(),
  ).toFixed(1);
  for (const [k, v] of Object.entries({
    camSize: ui.camSize + "px",
    mapSize: ui.mapSize + "px",
    alpha: ui.opacity / 100,
  })) {
    document.documentElement.style.setProperty("--" + k, v);
  }
}
export function landmark(i, p, where) {
  const [name, , , height] = peaks[i];
  return [
    String(i + 1),
    ui[where + "Names"] && name,
    ui[where + "Height"] && Math.round(height / 0.3048) + " ft",
    ui[where + "Dist"] && distance(p.dist),
    ui[where + "Bearing"] && p.bearing.toFixed(2) + "°",
  ]
    .filter(Boolean)
    .join(" · ");
}
export function planeText(p, k) {
  return [
    (k === "map" ? ui.mapLabels : ui.camFlight) && p.name,
    ui[k + "Type"] && p.type,
    ui[k + "Registration"] && p.reg,
    ui[k + "Alt"] && p.alt + " ft",
    ui[k + "AircraftDist"] && distance(p.dist),
    ui[k + "Speed"] && p.speed + " kt",
  ].filter(Boolean);
}
// Invert the same rectilinear lens, roll, tilt and heading used by the overlay.
export function unproject(c, x, y, w, h) {
  if (c.frame) {
    const point = c.frame.toImage(x, y);
    if (!point.visible) {
      return null;
    }
    return unproject(c.source, point.x, point.y, c.frame.width, c.frame.height);
  }
  const f = w / 2 / Math.tan((c.fov * rad) / 2),
    dx = (x - w / 2) / f,
    dy = (y - h / 2) / f,
    r = Math.hypot(dx, dy);
  let q = r;
  for (let i = 0; i < 12; i++) {
    const slope = 1 + 3 * c.k1 * q * q + 5 * c.k2 * q ** 4;
    if (slope <= 0) {
      return null;
    }
    q -= (q * (1 + c.k1 * q * q + c.k2 * q ** 4) - r) / slope;
  }
  if (
    !Number.isFinite(q) ||
    q < 0 ||
    Math.abs(q * (1 + c.k1 * q * q + c.k2 * q ** 4) - r) > 1e-6
  ) {
    return null;
  }
  const a = c.roll * rad,
    b = c.pitch * rad,
    k = r ? q / r : 1;
  const right = (dx * Math.cos(a) - dy * Math.sin(a)) * k,
    down = (dy * Math.cos(a) + dx * Math.sin(a)) * k;
  const forward = Math.cos(b) + down * Math.sin(b),
    up = Math.sin(b) - down * Math.cos(b);
  return {
    bearing: (c.heading + Math.atan2(right, forward) / rad + 360) % 360,
    elevation: Math.atan2(up, Math.hypot(right, forward)) / rad,
  };
}
export function lineOfSight(c, canvas, w, h, lines) {
  if (!ui.bearings) {
    return;
  }
  const ctx = canvas.getContext("2d");
  lines.forEach(({ angle, color, index, elevation }, i) => {
    ctx.beginPath();
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    let prev = false,
      hit = false;
    for (let e = -85; e < 86; e += 0.25) {
      const p = reference(c, [angle, e], w, h);
      if (p.visible) {
        if (prev) {
          ctx.lineTo(p.x, p.y);
        } else {
          ctx.moveTo(p.x, p.y);
        }
        hit = true;
      }
      prev = p.visible;
    }
    ctx.stroke();
    if (Number.isFinite(elevation)) {
      const p = reference(c, [angle, elevation], w, h);
      if (p.visible) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, 6, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    const right = ((angle - c.heading + 540) % 360) - 180 > 0;
    const y = 62 + (i % 6) * 23;
    let x = right ? w - 52 : 52;
    if (hit) {
      let p = reference(c, [angle, c.pitch], w, h);
      for (let j = 0; j < 4; j++) {
        const r = unproject(c, p.x, y, w, h);
        if (!r) {
          break;
        }
        p = reference(c, [angle, r.elevation], w, h);
      }
      x = Math.max(52, Math.min(w - 52, p.x));
    }
    ctx.fillStyle = color;
    ctx.fillRect(x - 50, y - 10, 100, 20);
    ctx.fillStyle = "white";
    ctx.font = "bold 12px Segoe UI";
    ctx.textAlign = "center";
    ctx.fillText(
      (!hit && !right ? "← " : "") +
        index +
        " · " +
        angle.toFixed(2) +
        "°" +
        (!hit && right ? " →" : ""),
      x,
      y + 4,
    );
  });
}
