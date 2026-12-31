const { sin, cos, tan, sqrt, hypot, atan2 } = Math,
  rad = Math.PI / 180;
const A = 6378137,
  F = 1 / 298.257223563,
  E2 = F * (2 - F);
function prime(lat) {
  return A / sqrt(1 - E2 * sin(lat) ** 2);
}
function xyz(lat, lon, height) {
  const p = lat * rad,
    l = lon * rad,
    N = prime(p);
  return [
    (N + height) * cos(p) * cos(l),
    (N + height) * cos(p) * sin(l),
    (N * (1 - E2) + height) * sin(p),
  ];
}
export function local(c, lat, lon, height) {
  const origin = xyz(c.lat, c.lon, c.height);
  const [x, y, z] = xyz(lat, lon, height).map((v, i) => v - origin[i]);
  const l = c.lon * rad,
    p = c.lat * rad,
    r = x * cos(l) + y * sin(l);
  return [
    y * cos(l) - x * sin(l),
    z * cos(p) - r * sin(p),
    z * sin(p) + r * cos(p),
  ];
}
export function project(c, lat, lon, height, w, h) {
  const [e, n, u] = local(c, lat, lon, height);
  return ray(c, e, n, u, w, h);
}
// Media rotates around its centre. Text and leader lines use viewport pixels.
export function imageFrame(w, h, aspect, angle, fill) {
  const width = Math.min(w, h * aspect),
    height = width / aspect;
  const a = angle * rad,
    cx = cos(a),
    sy = sin(a),
    C = Math.abs(cx),
    S = Math.abs(sy);
  // Inverse-rotate the viewport corners to find the smallest covering scale.
  const scale = fill
    ? Math.max((w * C + h * S) / width, (w * S + h * C) / height)
    : Math.min(1, w / (width * C + height * S), h / (width * S + height * C));
  function point(x, y, wide, high) {
    return { x, y, visible: x >= 0 && x < wide && y >= 0 && y < high };
  }
  return {
    width,
    height,
    scale,
    toScreen(x, y) {
      const dx = (x - width / 2) * scale,
        dy = (y - height / 2) * scale;
      return point(w / 2 + cx * dx - sy * dy, h / 2 + sy * dx + cx * dy, w, h);
    },
    toImage(x, y) {
      const dx = (x - w / 2) / scale,
        dy = (y - h / 2) / scale;
      return point(
        width / 2 + cx * dx + sy * dy,
        height / 2 - sy * dx + cx * dy,
        width,
        height,
      );
    },
  };
}
function ray(c, e, n, u, w, h) {
  if (c.frame) {
    const p = ray(c.source, e, n, u, c.frame.width, c.frame.height);
    const screen = c.frame.toScreen(p.x, p.y);
    return {
      ...p,
      x: screen.x,
      y: screen.y,
      visible: p.visible && screen.visible,
      outside: p.outside ?? (!screen.visible ? "Outside levelled crop" : null),
    };
  }
  const a = c.heading * rad,
    b = c.pitch * rad,
    r = c.roll * rad,
    f = w / 2 / tan((c.fov * rad) / 2);
  const forward = e * sin(a) + n * cos(a),
    z = forward * cos(b) + u * sin(b);
  const right = (e * cos(a) - n * sin(a)) / z,
    down = (forward * sin(b) - u * cos(b)) / z;
  // Forward Brown radial distortion maps the ideal ray onto the uncorrected photo.
  const radius2 = right ** 2 + down ** 2,
    scale = 1 + c.k1 * radius2 + c.k2 * radius2 ** 2;
  const x = w / 2 + f * scale * (right * cos(r) + down * sin(r)),
    y = h / 2 + f * scale * (down * cos(r) - right * sin(r));
  const outside = !(z > 0)
    ? "Behind camera"
    : !(
          scale > 0 &&
          1 + 3 * c.k1 * radius2 + 5 * c.k2 * radius2 ** 2 > 0 &&
          radius2 < 9
        )
      ? "Outside lens model"
      : x < 0
        ? "Left of frame"
        : x >= w
          ? "Right of frame"
          : y < 0
            ? "Above frame"
            : y >= h
              ? "Below frame"
              : null;
  return {
    x,
    y,
    visible: !outside,
    outside,
    dist: hypot(e, n) / 1852,
    bearing: (atan2(e, n) / rad + 360) % 360,
  };
}
export function predict(a, time, now) {
  const dt = Math.max(
    0,
    (now - (a.fixTime ?? time)) / 1000 +
      (a.fixTime != null ? 0 : (a.seen_pos ?? a.seen ?? 0)),
  );
  if (dt > 45) {
    return null;
  }
  const angle = [a.track, a.true_heading, a.mag_heading].find(Number.isFinite);
  const travel =
    Number.isFinite(angle) && Number.isFinite(a.gs)
      ? ((a.gs * 1852) / 3600) * dt
      : 0;
  const p = a.lat * rad,
    N = prime(p),
    M = (N * (1 - E2)) / (1 - E2 * sin(p) ** 2);
  const climb = a.geom_rate ?? a.baro_rate ?? 0;
  return {
    lat: a.lat + (travel * cos((angle || 0) * rad)) / M / rad,
    lon: a.lon + (travel * sin((angle || 0) * rad)) / (N * cos(p)) / rad,
    ft: (a.alt_geom ?? a.alt_baro) + (climb * dt) / 60,
    dt,
  };
}
import calibration from "./calibration.json" with { type: "json" };
export const { peaks, anchors, solar, stars } = calibration;
// Fit rotations and focal length with damped Gauss-Newton. Optionally estimate k1 from distributed stars.
export function fit(c, points, w, h, lens = false) {
  const keys = ["heading", "pitch", "roll", "fov"];
  if (lens) {
    keys.push("k1");
  }
  const residual = (v) =>
    points.flatMap(([idx, x, y]) => {
      const p = reference(v, idx, w, h);
      return [p.x - x * w, p.y - y * h];
    });
  const v = { ...c };
  for (let i = 0; i < 24; i++) {
    const r = residual(v),
      J = keys.map((k) =>
        residual({ ...v, [k]: v[k] + 0.0001 }).map(
          (x, j) => (x - r[j]) * 10000,
        ),
      );
    const dot = (a, b) => a.reduce((s, x, j) => s + x * b[j], 0);
    const mat = J.map((a, k) => [
      ...J.map((b, j) => dot(a, b) + (k === j ? 0.001 : 0)),
      -dot(a, r),
    ]);
    for (let k = 0; k < keys.length; k++) {
      const row = mat[k].map((x) => x / mat[k][k]);
      mat.forEach((line, j) => {
        if (j !== k) {
          mat[j] = line.map((x, n) => x - line[k] * row[n]);
        }
      });
      mat[k] = row;
    }
    keys.forEach((k, j) => {
      v[k] += Math.max(-5, Math.min(5, mat[j][keys.length]));
    });
    if (mat.every((line) => Math.abs(line[keys.length]) < 1e-7)) {
      break;
    }
  }
  v.heading = (v.heading + 360) % 360;
  if (
    !keys.every((k) => Number.isFinite(v[k])) ||
    Math.abs(v.k1) > 0.5 ||
    v.fov < 20 ||
    v.fov > 110 ||
    Math.abs(v.roll) > 30 ||
    v.pitch < -30 ||
    v.pitch > 50 ||
    points.some(([i]) => !reference(v, i, w, h).visible)
  ) {
    throw Error("Check the peak locations and try again.");
  }
  return v;
}

export function reference(c, index, w, h) {
  if (typeof index === "number") {
    return project(c, ...peaks[index].slice(1), w, h);
  }
  const [az, el] = index.slice(0, 2).map((x) => x * rad);
  return ray(c, sin(az) * cos(el), cos(az) * cos(el), sin(el), w, h);
}

// Signed ground distance (metres) to a line through the summit, normal to
// the camera-to-summit direction. Ignore altitude so climbing never changes sides.
export function summitLine(camera) {
  const [, lat, lon] = peaks[0];
  const [east, north] = local(camera, lat, lon, 0);
  const length = Math.hypot(east, north);
  const angle = Math.atan2(east, north) / rad;
  function offset(point) {
    const [x, y] = local(camera, point.lat, point.lon, 0);
    return (x * east + y * north) / length - length;
  }
  return { length, angle, offset };
}

export function landmarkState(c, index) {
  const [, lat, lon] = peaks[index];
  const offset = summitLine(c).offset({ lat, lon });
  const {
    origin: [lat0, lon0, height],
    samples,
  } = calibration.sightlines;
  const sameSite =
    Math.hypot((c.lat - lat0) * 111000, (c.lon - lon0) * 76000) < 30;
  const obstruction = sameSite
    ? Math.max(
        ...samples[index].map(
          ([ratio, gap]) => gap - (c.height - height) * (1 - ratio),
        ),
      )
    : null;
  const hidden = obstruction !== null && obstruction > 20;
  const side =
    index === 0 ? "Summit line" : offset > 0 ? "Beyond summit" : "Camera side";
  return {
    hidden,
    obstruction,
    side,
    color: index === 0 ? "#fff" : offset > 0 ? "#ffbf69" : "#7bf0cf",
  };
}

// The server defines the replay window. The renderer only indexes its deltas.
export function replayWindow(previous, delta) {
  const kept = previous.filter(
    (f) => f.now >= delta.oldest && f.now <= delta.latest,
  );
  const newer = delta.frames
    .filter((f) => f.now > (kept.at(-1)?.now ?? 0))
    .map((f) => ({ ...f, lookup: new Map(f.ac.map((a) => [a.hex, a])) }));
  return [...kept, ...newer];
}
export function frameAt(frames, cursor, cadence) {
  if (cursor === null) {
    return frames.at(-1);
  }
  const before = frames.findLast((f) => f.now <= cursor);
  return !before || cursor - before.now > (cadence + 10) * 1000
    ? { now: cursor, ac: [], gap: true }
    : before;
}
