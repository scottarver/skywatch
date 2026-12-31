import { predict, project } from "./geometry.mjs";
import { visibilityReason, minimum } from "./visibility.mjs";

// Evaluate the frame once. Diagnostics and the viewer share the result.
export function assessAircraft(a, scene) {
  const { view, divider, w, h, settings, time, reportTime, prediction } = scene;
  const position = prediction
    ? predict(a, reportTime, time)
    : { lat: a.lat, lon: a.lon, ft: a.alt_geom ?? a.alt_baro };
  if (!position) {
    return { reason: "Position older than 45 s" };
  }
  if (a.alt_baro === "ground") {
    return { reason: "On ground" };
  }
  if (a.seen_pos > 60) {
    return { reason: "Position older than 60 s" };
  }
  if (![position.lat, position.lon, position.ft].every(Number.isFinite)) {
    return { reason: "Missing position or altitude" };
  }
  const projection = project(
    view,
    position.lat,
    position.lon,
    position.ft * 0.3048,
    w,
    h,
  );
  projection.ft = position.ft;
  projection.beyond = divider.offset(position) > 0;
  const reason =
    projection.dist > 100
      ? "Outside 100 NM coverage"
      : visibilityReason(view, projection, settings);
  return { position, projection, reason };
}
const keys =
  "hex flight r t lat lon alt_baro alt_geom seen seen_pos fixTime gs track true_heading mag_heading geom_rate baro_rate source".split(
    " ",
  );
function report(a) {
  return Object.fromEntries(
    keys.filter((k) => a[k] != null).map((k) => [k, a[k]]),
  );
}
export function explain(a, decision, scene) {
  const { projection: p, position, reason } = decision;
  const { view, settings, clean, placing, markers, labels } = scene;
  const result = { report: report(a), position, reason };
  if (!p) {
    return result;
  }
  result.distanceNM = p.dist;
  result.bearingDegrees = p.bearing;
  result.side = p.beyond ? "Beyond summit" : "Camera side";
  result.minimumFeet = minimum(view, p.dist * 1852, p.bearing);
  result.pixel = { x: p.x, y: p.y };
  result.inCameraFrame = p.visible;
  result.marker = markers.has(a.hex) && !clean && !placing;
  result.label = labels.has(a.hex) && !clean && !placing;
  if (!reason) {
    result.reason = !p.visible
      ? p.outside || "Outside camera"
      : clean
        ? "Overlays hidden"
        : placing
          ? "Marking calibration point"
          : !settings.planes
            ? "Aircraft layer off"
            : !settings.labels
              ? "Flight labels off"
              : !result.label
                ? "Marker only — no label fields or space"
                : "Displayed";
  }
  return result;
}
export function replayReports(frames) {
  return frames.map((f) => ({
    now: f.now,
    sources: f.sources,
    ac: f.ac.map(report),
  }));
}
export function downloadDebug(payload) {
  const link = document.createElement("a");
  link.download =
    "skywatch-" + new Date().toISOString().replace(/[:.]/g, "-") + ".json";
  link.href = URL.createObjectURL(
    new Blob([JSON.stringify(payload)], { type: "application/json" }),
  );
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}
