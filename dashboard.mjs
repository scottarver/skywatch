import { bindAlerts, shouldListen } from "./src/alerts.js";
import {
  assessAircraft,
  explain,
  replayReports,
  downloadDebug,
} from "./diagnostics.js";
import { bindWorkspace, radarMarkup, placeLandmark } from "./src/workspace.js";
import {
  ui,
  initOptions,
  restore,
  distance,
  factor,
  landmark,
  planeText,
  unproject,
  lineOfSight,
} from "./layers.mjs";
import {
  terrain,
  horizon,
  passesVisibility,
  chart,
  setupChart,
} from "./visibility.mjs";
import { sky, setupSky, setSkyMedia } from "./sky.mjs";
let sightlines = [],
  cursor = null;
import { createMap } from "./map.mjs";
import {
  imageFrame,
  replayWindow,
  frameAt,
  summitLine,
  landmarkState,
  project as ray,
  predict,
  fit,
  peaks,
  reference,
  solar,
  anchors,
  stars,
} from "./geometry.mjs";
const project = (...args) => ray(cfg, ...args);
import ridge from "./ridge.json" with { type: "json" };
let points = [],
  placing = null,
  undo = null;
const $ = (id) => document.getElementById(id);
import calibration from "./calibration.json" with { type: "json" };
const defaults = calibration.profiles[0].cfg;
let activeProfile = calibration.profiles.findIndex(
    (p) => p.name === calibration.defaultProfile,
  ),
  method = "";
const storageKey = "skywatch.view.v1";
function readView() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (saved && calibration.profiles.some((p) => p.name === saved.profile)) {
      return saved;
    }
  } catch {
    return null;
  }
  return null;
}
const session = readView();
const audioAlerts = bindAlerts();
const workspace = bindWorkspace(session, (group) => {
  if (group === "panel") {
    placing = null;
  }
  remember();
  draw();
});
const fields = ["mode", "minutes", "rate", "skyMode", "skyDate", "inspect"];
let lastRender, feedState;
let viewReady = false,
  saveTimer;
function saveView() {
  if (!viewReady) {
    return;
  }
  try {
    localStorage.setItem(
      storageKey,
      JSON.stringify({
        profile: calibration.profiles[activeProfile].name,
        draft: $("state").textContent ? { cfg, points, method } : null,
        display: ui,
        selected,
        map: renderMap.snapshot(),
        night:
          $("photo").getAttribute("src") === "night.svg" && !$("photo").hidden,
        feedVersion: 2,
        fields: Object.fromEntries(fields.map((id) => [id, $(id).value])),
        workspace: workspace.state,
      }),
    );
  } catch {
    $("state").textContent = "Local save failed";
  }
}
function remember() {
  if (!viewReady) {
    return;
  }
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveView, 120);
}
function dirty(label) {
  method = label;
  $("state").textContent = "Local edits";
  $("state").title = label;
  $("startup").disabled = true;
}
function loadProfile(i) {
  activeProfile = i;
  const p = calibration.profiles[i];
  restore({ ...calibration.displayDefaults, ...p.display });
  cfg = { ...p.cfg };
  points = structuredClone(p.marks);
  placing = undo = null;
  method = p.method;
  $("camera").replaceChildren(
    ...[...new Set(calibration.profiles.map((v) => v.camera))].map(
      (name) => new Option(name, name),
    ),
  );
  $("camera").value = p.camera;

  $("preset").replaceChildren(
    ...calibration.profiles.flatMap((v, j) =>
      v.camera === p.camera
        ? [
            new Option(
              v.name +
                (v.name === calibration.defaultProfile ? " · startup" : ""),
              j,
            ),
          ]
        : [],
    ),
  );
  $("preset").value = String(i);
  $("state").textContent = "";
  $("preset").title = method;
  $("startup").disabled = p.name === calibration.defaultProfile;
  controls();
  draw();
}
$("preset").onchange = () => loadProfile(+$("preset").value);
$("camera").onchange = () => {
  const list = calibration.profiles;
  const match = (p) => p.camera === $("camera").value;
  const i = list.findIndex(
    (p) => match(p) && p.name === calibration.defaultProfile,
  );
  loadProfile(i < 0 ? list.findIndex(match) : i);
};
$("addCamera").onclick = () => {
  const name = prompt(
    "Camera name. The first profile copies the current alignment. Choose Webcam or Open media to change the input.",
  )?.trim();
  if (!name) {
    return;
  }
  if (calibration.profiles.some((p) => p.camera === name)) {
    return alert("That camera already exists.");
  }
  persist(false, name);
};
async function persist(startup, newCamera) {
  const camera = newCamera || calibration.profiles[activeProfile].camera;
  const name = newCamera
    ? newCamera + " · initial"
    : startup
      ? calibration.profiles[activeProfile].name
      : prompt("New camera profile name")?.trim();
  if (!name) {
    return;
  }
  try {
    const r = await fetch("/profiles", {
      method: "POST",
      headers: { "X-Skywatch": "1", "Content-Type": "application/json" },
      body: JSON.stringify({
        name,
        cfg,
        camera,
        display: ui,
        marks: newCamera ? [] : points,
        method: newCamera ? "Copied alignment · verify this camera" : method,
        startup,
      }),
    });
    if (!r.ok) {
      throw Error(await r.text());
    }
    Object.assign(calibration, await r.json());
    loadProfile(calibration.profiles.findIndex((p) => p.name === name));
  } catch (e) {
    alert(e.message);
  }
}
$("saveProfile").onclick = () => persist(false);
$("startup").onclick = () => persist(true);
let cfg, data, selected, stream, blob;
const { atan2, hypot } = Math;
function element(parent, cls, txt = "", type = "div") {
  const el = document.createElement(type);
  el.className = cls;
  el.textContent = txt;
  parent.append(el);
  return el;
}
function controls() {
  $("tune").replaceChildren();
  for (const [key, title, min, max, step] of [
    ["heading", "Heading °", 0, 360, 0.1],
    ["pitch", "Tilt °", -30, 50, 0.1],
    ["fov", "Horizontal view °", 20, 110, 0.01],
    ["roll", "Roll °", -30, 30, 0.01],
    ["k1", "Radial k1", -0.5, 0.5, 0.001],
    ["k2", "Radial k2", -0.5, 0.5, 0.001],
    ["height", "Elevation m", -500, 5000, 1],
    ["lat", "Latitude", -90, 90, 0.000001],
    ["lon", "Longitude", -180, 180, 0.000001],
  ]) {
    const lab = element($("tune"), "", "", "label"),
      s = element(lab, "", title, "span"),
      i = element(lab, "", "", "input");
    i.type = ["height", "lat", "lon"].includes(key) ? "number" : "range";
    Object.assign(i, { min, max, step, value: cfg[key] });
    function update() {
      s.textContent =
        title + (i.type === "range" ? "  " + Number(cfg[key].toFixed(4)) : "");
    }
    i.oninput = () => {
      if (i.value && +i.value >= min && +i.value <= max) {
        cfg[key] = +i.value;
        update();
        dirty("Manual adjustment");
        draw();
      }
    };
    update();
  }
  element($("tune"), "", "Reset alignment", "button").onclick = () => {
    loadProfile(activeProfile);
  };
  calibrationControls();
}
initOptions(() => {
  dirty("Display settings");
  draw();
});
setupSky(draw, (obj) => {
  workspace.hideOverlays(false);
  workspace.choose("panel", "align");
  placing = [obj.az, obj.el, obj.name, obj.when];
  draw();
});
setupChart((id) => {
  selected = id;
  draw();
});
if (session) {
  activeProfile = calibration.profiles.findIndex(
    (p) => p.name === session.profile,
  );
}
loadProfile(activeProfile);
if (session) {
  restore({ ...ui, ...session.display });
  if (session.draft) {
    cfg = session.draft.cfg;
    points = session.draft.points;
    dirty(session.draft.method);
    controls();
  }
  selected = session.selected;

  for (const id of fields) {
    $(id).value =
      id === "mode" && !session.feedVersion && session.fields[id] === "live"
        ? "fusion"
        : session.fields[id];
  }
}

function at(el, x, y) {
  el.style.left = x + "px";
  el.style.top = y + "px";
  return el;
}
function draw() {
  const m = $("marks"),
    el = $("photo").hidden ? $("movie") : $("photo"),
    aspect =
      (!$("replayImage").hidden &&
        $("replayImage").naturalWidth / $("replayImage").naturalHeight) ||
      el.naturalWidth / el.naturalHeight ||
      el.videoWidth / el.videoHeight ||
      16 / 9;
  const w = el.clientWidth,
    h = el.clientHeight;
  if (!w || !h) {
    return;
  }
  const angleDeg = ui.level ? cfg.roll : 0;
  const frame = imageFrame(w, h, aspect, angleDeg, ui.level && ui.fillFrame);
  const view = { ...cfg, source: cfg, frame };
  $("scene").onclick = (e) => clickBearing(e, view);
  at(m, 0, 0);
  m.style.width = w + "px";
  m.style.height = h + "px";
  for (const layer of [el, $("replayImage")]) {
    layer.style.transform = ui.level
      ? "rotate(" + angleDeg + "deg) scale(" + frame.scale + ")"
      : "";
  }
  m.replaceChildren();
  terrain(cfg, ridge);

  if (!data || !w) {
    calibrationView(view, m, w, h, []);
    return;
  }
  const displayTime = cursor ?? Date.now();
  const canvas = element(m, "tracks", "", "canvas");
  canvas.width = Math.round(w * 2);
  canvas.height = Math.round(h * 2);
  const ctx = canvas.getContext("2d");
  ctx.scale(2, 2);
  ctx.lineWidth = 2.6;
  ctx.lineCap = "round";
  ctx.shadowColor = "#102337";
  ctx.shadowBlur = 3;
  const all = [];
  const divider = summitLine(cfg);
  if (
    ui.planes &&
    ui.trails &&
    ui.fullReplay &&
    !message &&
    frames.length > 1
  ) {
    drawReplay(view, divider, w, h, ctx);
  }
  const scene = {
    view,
    divider,
    w,
    h,
    settings: ui,
    time: displayTime,
    reportTime: data.now,
    prediction: !message && ui.prediction,
    markers: new Set(),
    labels: new Set(),
  };
  const decisions = data.ac.map((a) => assessAircraft(a, scene));
  for (const [index, a] of data.ac.entries()) {
    const { reason, position: pos, projection: obj } = decisions[index];
    if (reason) {
      continue;
    }
    const ft = pos.ft;
    obj.side = obj.beyond ? "Beyond summit" : "Camera side";
    obj.color = ui.depth ? (obj.beyond ? "#ffbf69" : "#7bf0cf") : "#ecf4ff";

    obj.rotation = flightPath(view, a, pos, obj, w, h, ctx);
    all.push({
      ...obj,
      lat: pos.lat,
      lon: pos.lon,
      id: a.hex,
      source: a.source,
      name: a.flight?.trim() || a.r || a.hex.toUpperCase(),
      type: a.t || "—",
      speed: Math.round(a.gs || 0),
      alt: Math.round(ft).toLocaleString("en-US"),
      reg: a.r || a.hex,
    });
  }
  $("range").textContent = distance(ui.range);
  const target = all.find((p) => p.id === selected);
  if (!target) {
    selected = null;
  }
  if (!$("visibility").hidden) {
    chart(cfg, all, target, ui.bearings ? sightlines.at(-1) : null);
  }
  renderMap(cfg, all, selected);
  const visible = all.filter((a) => a.visible).sort((a, b) => a.dist - b.dist);
  audioAlerts.update(
    visible.map((p) => p.id),
    shouldListen({
      mode: $("mode").value,
      cursor,
      report: data.now,
      now: Date.now(),
      cadence,
      gap: data.gap,
    }),
    $("camera").value,
  );
  calibrationView(view, m, w, h, visible);
  $("inFrame").textContent = visible.length;
  $("nearby").textContent = all.length;
  const listed =
    workspace.state.scope === "nearby"
      ? [...all].sort((a, b) => a.dist - b.dist)
      : visible;
  const list = $("list");
  const scroll =
    list.dataset.scope === workspace.state.scope ? list.scrollTop : 0;
  list.dataset.scope = workspace.state.scope;
  list.replaceChildren();
  if (!listed.length) {
    element(
      list,
      "",
      data.gap
        ? "No reports for this time."
        : data.now
          ? all.length
            ? "No aircraft in frame"
            : "No aircraft in range"
          : "Waiting for aircraft data…",
      "p",
    );
  }

  const boxes = [...m.querySelectorAll(".peak span:not([hidden])")].map(
    (tag) => {
      const r = tag.getBoundingClientRect();
      const center = imagePoint(r.left + r.width / 2, r.top + r.height / 2);
      return {
        x: center.x - tag.offsetWidth / 2,
        y: center.y - tag.offsetHeight / 2,
        width: tag.offsetWidth,
        height: tag.offsetHeight,
      };
    },
  );
  for (const a of listed) {
    const on = a.id === selected,
      choose = () => {
        selected = on ? null : a.id;
        draw();
      };
    const row = element(list, "row" + (on ? " active" : ""), "", "button");
    row.onclick = choose;
    row.title = [a.source, a.side].filter(Boolean).join(" · ");
    element(row, "", distance(a.dist), "span");
    row.append(a.name);
    element(row, "", a.type + "  ·  " + a.alt + " ft  ·  " + a.speed + " kt");
    if (ui.depth) {
      row.style.borderLeft = "3px solid " + a.color;
    }
    if (on) {
      element(row, "", a.reg + "  ·  Bearing " + a.bearing.toFixed(1) + "°");
    }
    if (!a.visible || !ui.planes) {
      continue;
    }
    scene.markers.add(a.id);
    const pin = at(
      element(m, "pin" + (on ? " selected" : ""), "✈", "button"),
      a.x,
      a.y,
    );
    pin.style.color = a.color;
    pin.style.borderColor = a.color;
    pin.title = a.name + " • " + a.alt + " ft";
    pin.onclick = choose;
    pin.textContent = "";
    const icon = element(pin, "plane", a.rotation === null ? "•" : "✈", "span");
    icon.style.transform = "rotate(" + (a.rotation || 0) + "rad)";
    const parts = planeText(a, "cam");
    if (!ui.labels || !parts.length) {
      continue;
    }
    let pos;
    search: for (const dy of [-69, 20, -135, 86, -201, 152, -267, 218]) {
      for (const dx of [17, -149, -66, 85, -217]) {
        const x = Math.max(3, Math.min(w - 135, a.x + dx)),
          y = a.y + dy;
        if (
          y < 4 ||
          y > h - 68 ||
          boxes.some(
            (b) =>
              x < b.x + b.width + 3 &&
              x + 135 > b.x &&
              y < b.y + b.height + 3 &&
              y + 64 > b.y,
          ) ||
          visible.some(
            (p) =>
              p.x > x - 14 && p.x < x + 132 && p.y > y - 14 && p.y < y + 78,
          )
        ) {
          continue;
        }
        pos = { x, y };
        break search;
      }
    }
    if (!pos && !on) {
      continue;
    }
    const { x, y } = pos || { x: 5, y: 50 };
    boxes.push({ x, y, width: 132, height: 61 });
    const line = at(element(m, "leader"), a.x, a.y),
      dx = x + 59 - a.x,
      dy = y + 22 - a.y;
    line.style.width = hypot(dx, dy) + "px";
    line.style.transform = "rotate(" + atan2(dy, dx) + "rad)";
    const tag = at(
      element(m, "tag" + (on ? " selected" : ""), parts[0], "button"),
      x,
      y,
    );
    scene.labels.add(a.id);
    tag.style.borderLeft = "3px solid " + a.color;
    tag.onclick = choose;

    if (parts.length > 1) {
      element(tag, "", parts.slice(1).join(" · "), "em");
    }
  }
  list.scrollTop = scroll;
  lastRender = { scene, decisions, frame: data };
  $("radar").innerHTML = radarMarkup(all, cfg, ui.range, ui.depth, selected);
}

function calibrationControls() {
  const panel = element($("tune"), "panel");
  const sel = element(panel, "", "", "select");
  sel.id = "peak";
  peaks.forEach(([name, ...pt], i) =>
    sel.add(
      new Option(
        i +
          1 +
          " · " +
          name +
          " · " +
          project(...pt, 100, 100).dist.toFixed(1) +
          " nm",
        i,
      ),
    ),
  );
  sel.onchange = () => draw();
  element(panel, "", "Mark point", "button").onclick = () => {
    workspace.hideOverlays(false);
    placing = +sel.value;
    draw();
  };
  element(panel, "", "Fit view", "button").onclick = () => applyFit(points);
  element(panel, "", "Clear marks", "button").onclick = () => {
    points = [];
    placing = null;
    dirty("Cleared marks");
    draw();
  };
  if (solar.length) {
    element(panel, "", "Sunrise fit", "button").onclick = () =>
      applyFit([...solar, ...anchors]);
  }
  if (stars.length) {
    element(panel, "", "Star fit", "button").onclick = () =>
      applyFit(stars, true);
  }
  element(panel, "", "Undo fit", "button").onclick = () => {
    if (undo) {
      cfg = undo;
      undo = null;
      saveFit("Restored settings");
    }
  };
  element(panel, "", "", "span").id = "residual";
  element($("tune"), "", "Avoid terrain-hidden markers when fitting.");
}
function saveFit(reason) {
  placing = null;
  dirty(reason);
  controls();
  draw();
}
function applyFit(set, useStars = false) {
  if (set.length < 2) {
    return alert("Mark at least two different landmarks.");
  }
  try {
    const next = fit(
      useStars ? { ...defaults, k1: 0 } : set === points ? cfg : defaults,
      set,
      3840,
      2160,
      useStars,
    );
    const rms = Math.sqrt(
      set.reduce((s, [i, x, y]) => {
        const p = reference(next, i, 3840, 2160);
        return s + (p.x - x * 3840) ** 2 + (p.y - y * 2160) ** 2;
      }, 0) / set.length,
    );
    undo = { ...cfg };
    cfg = next;
    saveFit(
      (useStars ? "Stars" : set === points ? "Peaks" : "Sunrise") +
        " · " +
        set.length +
        " points · " +
        rms.toFixed(2) +
        " px RMS",
    );
    $("residual").textContent =
      set.length +
      " points · " +
      rms.toFixed(1) +
      " px RMS at 4K" +
      (set.length === 2 ? " · add a third to verify" : "");
  } catch (e) {
    alert(e.message);
  }
}
function imagePoint(x, y) {
  const box = $("marks").getBoundingClientRect();
  return {
    x: x - box.left,
    y: y - box.top,
    width: box.width,
    height: box.height,
  };
}
function calibrationView(view, m, w, h, visible) {
  const active = placing !== null;
  m.classList.toggle("placing", active);
  m.onclick = active
    ? (e) => {
        e.stopPropagation();
        const click = imagePoint(e.clientX, e.clientY);
        const point = view.frame.toImage(click.x, click.y);
        if (!point.visible) {
          return;
        }
        points = points.filter(([i]) => i !== placing);
        dirty("Edited calibration marks");
        points.push([
          placing,
          point.x / view.frame.width,
          point.y / view.frame.height,
        ]);
        placing = null;
        draw();
      }
    : null;
  if (!w) {
    return;
  }
  const path = element(m, "ridge", "", "canvas");
  path.width = Math.round(w * 2);
  path.height = Math.round(h * 2);
  const ctx = path.getContext("2d");
  ctx.scale(2, 2);

  horizon(view, ctx, w, h);
  if (ui.ridge) {
    for (const [series, color] of [
      [ridge, "#36ffd1"],
      [calibration.foothills, "#ffce71"],
    ]) {
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      let prev = false;
      for (const pt of series) {
        const p = ray(view, ...pt, w, h);
        if (p.visible) {
          if (prev) {
            ctx.lineTo(p.x, p.y);
          } else {
            ctx.moveTo(p.x, p.y);
          }
        }
        prev = p.visible;
      }
      ctx.stroke();
    }
  }
  sky(view, ctx, w, h, cursor ?? Date.now());
  lineOfSight(view, path, w, h, sightlines);
  const occupied = ui.planes
    ? visible.map((p) => ({ x: p.x - 16, y: p.y - 16, tw: 32, th: 32 }))
    : [];
  occupied.push(
    { x: 0, y: 0, tw: 118, th: 47 },
    { x: w - 92, y: 0, tw: 92, th: 47 },
  );
  peaks.forEach(([name, ...pt], i) => {
    if (
      ui.disabled.includes(i) ||
      !(i < 4 ? ui.peaks : i < 10 ? ui.hills : ui.pois)
    ) {
      return;
    }
    const p = ray(view, ...pt, w, h);
    if (!p.visible) {
      return;
    }
    const mark = at(element(m, i < 4 ? "peak" : "peak hill", "+"), p.x, p.y);
    const state = landmarkState(cfg, i);
    const tag = element(mark, "", landmark(i, p, "cam"), "span");
    if (ui.depth) {
      mark.style.color = state.color;
    }
    if (state.hidden) {
      mark.classList.add("occluded");
      mark.firstChild.textContent = "◇";
    }
    tag.title =
      name +
      " · " +
      state.side +
      (state.hidden ? " · Hidden by terrain" : "") +
      " · " +
      p.bearing.toFixed(2) +
      "° · " +
      distance(p.dist);
    const tw = tag.offsetWidth,
      th = tag.offsetHeight;
    const box = placeLandmark(
      { x: p.x, y: p.y, width: tw, height: th },
      { width: w, height: h },
      occupied,
      i < 4,
    );
    if (!box) {
      tag.hidden = true;
      mark.title = tag.title;
      return;
    }
    const { x, y } = box;
    occupied.push(box);
    tag.style.top = y - p.y + mark.offsetHeight / 2 + "px";
    tag.style.left = x - p.x + mark.offsetWidth / 2 + "px";
    ctx.strokeStyle = ui.depth ? state.color : i < 4 ? "#36ffd1" : "#ffce71";
    ctx.setLineDash(state.hidden ? [3, 3] : []);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(x + tw / 2, y + th / 2);
    ctx.stroke();
    if (!$("tune").hidden && +$("peak").value === i) {
      tag.classList.add("chosen");
    }
    tag.onclick = (e) => {
      if (placing !== null) {
        return;
      }
      e.stopPropagation();
      $("peak").value = i;
      if ($("tune").hidden && ui.bearings) {
        renderMap.addPoint({ lat: pt[0], lng: pt[1], height: pt[2], name });
      } else {
        draw();
      }
    };
  });
  if (!$("tune").hidden) {
    for (const [i, x, y] of points) {
      const marker = view.frame.toScreen(
        x * view.frame.width,
        y * view.frame.height,
      );
      if (!marker.visible) {
        continue;
      }
      at(
        element(m, "observed", "⊕" + (typeof i === "number" ? i + 1 : i[2])),
        marker.x,
        marker.y,
      );
    }
  }
  if (active) {
    element(
      m,
      "hint",
      "Click " +
        (typeof placing === "number" ? peaks[placing][0] : placing[2]) +
        " · Esc to cancel",
    );
  }
}

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    placing = null;
    draw();
  }
});

// Cache projected paths across cursor changes. Aircraft markers still use the cursor.
let replayPaths;
function drawReplay(view, divider, w, h, ctx) {
  const key = JSON.stringify([
    view.source,
    view.frame,
    w,
    h,
    ui.range,
    ui.minAlt,
    ui.maxAlt,
    ui.blockEarth,
    ui.blockLand,
    ui.side,
    ui.prediction,
    cadence,
  ]);
  if (
    replayPaths?.key !== key ||
    replayPaths.first !== frames[0] ||
    replayPaths.last !== frames.at(-1)
  ) {
    const paths = [new Path2D(), new Path2D()];
    const previous = new Map();
    for (const frame of frames) {
      for (const record of frame.ac) {
        const prev = previous.get(record.hex);
        previous.delete(record.hex);
        if (record.alt_baro === "ground" || record.seen_pos > 60) {
          continue;
        }
        const pos = ui.prediction
          ? predict(record, frame.now, frame.now)
          : { ...record, ft: record.alt_geom ?? record.alt_baro };
        if (!pos || !Number.isFinite(pos.ft)) {
          continue;
        }
        const p = ray(view, pos.lat, pos.lon, pos.ft * 0.3048, w, h);
        if (!p.visible) {
          continue;
        }
        p.ft = pos.ft;
        p.beyond = divider.offset(pos) > 0;
        if (!passesVisibility(view, p, ui)) {
          continue;
        }
        if (
          prev &&
          frame.now - prev.time < (cadence + 7) * 1000 &&
          hypot(p.x - prev.x, p.y - prev.y) < w * 0.15
        ) {
          const path = paths[Number(p.beyond)];
          path.moveTo(prev.x, prev.y);
          path.lineTo(p.x, p.y);
        }
        previous.set(record.hex, { x: p.x, y: p.y, time: frame.now });
      }
    }
    replayPaths = { key, first: frames[0], last: frames.at(-1), paths };
  }
  ctx.save();
  ctx.lineWidth = 2;
  ctx.globalAlpha = 0.85;
  replayPaths.paths.forEach((path, i) => {
    ctx.strokeStyle = ui.depth ? (i ? "#ffbf69" : "#7bf0cf") : "#ecf4ff";
    ctx.stroke(path);
  });
  ctx.restore();
}
function flightPath(view, a, pos, obj, w, h, ctx) {
  if (!obj.visible) {
    return null;
  }
  const time = cursor ?? Date.now();
  const path = [];
  if (!message && ui.planes && ui.trails && !ui.fullReplay) {
    for (let i = frames.length - 1; i >= 0; i--) {
      const f = frames[i];
      if (f.now > time) {
        continue;
      }
      if (time - f.now > ui.trailSeconds * 1000) {
        break;
      }
      const record = f.lookup.get(a.hex);
      if (record) {
        const fix = predict(record, f.now, f.now);
        if (fix) {
          path.unshift({ ...fix, time: f.now });
        }
      }
    }
    path.push({ ...pos, time });
    let prev;
    for (const pt of path) {
      const p = ray(view, pt.lat, pt.lon, pt.ft * 0.3048, w, h);
      if (
        prev &&
        prev.visible &&
        p.visible &&
        hypot(p.x - prev.x, p.y - prev.y) < w * 0.15 &&
        pt.time - prev.time < (cadence + 7) * 1000
      ) {
        ctx.beginPath();
        ctx.moveTo(prev.x, prev.y);
        ctx.lineTo(p.x, p.y);
        ctx.strokeStyle =
          "rgba(121,255,224," +
          Math.max(0, 1 - (time - pt.time) / (ui.trailSeconds * 1000)) +
          ")";
        ctx.stroke();
      }
      prev = { ...p, time: pt.time };
    }
  }
  const ahead = predict(
    { ...a, ...pos, alt_geom: pos.ft, fixTime: time },
    time,
    time + 2e3,
  );
  const q = ray(view, ahead.lat, ahead.lon, ahead.ft * 0.3048, w, h);
  if (hypot(q.x - obj.x, q.y - obj.y) > 0.01) {
    return atan2(q.y - obj.y, q.x - obj.x);
  }
  return null;
}

let message = "";
let frames = [];
let cadence = 15,
  playing = false,
  stamp = 0,
  minutes = 5,
  alertText = "",
  shotURL,
  recording = false;
const format = (t) =>
  new Date(t).toLocaleTimeString("en-US", {
    timeZone: "UTC",
    hour12: false,
  });
const duration = (ms) =>
  Math.floor(ms / 60000) +
  ":" +
  String(Math.floor(ms / 1000) % 60).padStart(2, "0");
function clearShots() {
  shotURL = null;
  $("replayImage").hidden = true;
  $("replayImage").removeAttribute("src");
}
async function capture() {
  const v = $("movie"),
    source = stream;
  if (
    recording ||
    !source ||
    v.readyState < 2 ||
    !v.videoWidth ||
    $("mode").value === "sample"
  ) {
    return;
  }
  recording = true;
  try {
    const t = Date.now(),
      c = document.createElement("canvas");
    c.width = Math.min(v.videoWidth, 1280);
    c.height = Math.round((v.videoHeight * c.width) / v.videoWidth);
    c.getContext("2d").drawImage(v, 0, 0, c.width, c.height);
    const jpeg = c.toDataURL("image/jpeg", 0.84).split(",")[1];
    await window.cameraFrame({ camera: $("camera").value, t, jpeg });
  } catch (e) {
    alertText = e.message;
  } finally {
    recording = false;
  }
}
async function replayCamera() {
  const img = $("replayImage");
  if (stream) {
    $("movie").style.visibility = cursor === null ? "" : "hidden";
  }
  if (cursor === null) {
    if (shotURL) {
      clearShots();
    }
    if (stream) {
      $("badge").textContent = "WEBCAM";
    }
    return;
  }
  const camera = $("camera").value,
    t = Math.floor(cursor / 250) * 250,
    key = camera + "/" + t;
  if (shotURL === key) {
    return;
  }
  shotURL = key;
  try {
    const shot = await window.cameraFrame({ camera, t });
    if (shotURL !== key) {
      return;
    }
    img.hidden = !shot;
    if (shot) {
      img.src = "data:image/jpeg;base64," + shot.jpeg;
    }
    if (stream) {
      $("badge").textContent = shot
        ? "REPLAY · " + format(shot.t)
        : "NO CAMERA FRAME";
    }
  } catch {
    if (shotURL === key) {
      img.hidden = true;
    }
  }
}
function display() {
  if ($("mode").value === "sample") {
    return;
  }
  const newest = frames.length
      ? Math.max(
          frames.at(-1).now,
          Math.min(Date.now(), frames.at(-1).now + cadence * 1000),
        )
      : 0,
    oldest = Math.max(frames[0]?.now ?? 0, newest - minutes * 60000);
  const ready = newest - oldest > 1000;
  for (const id of ["scrub", "back", "play", "goLive"]) {
    $(id).disabled = !ready;
  }
  if (!newest) {
    $("elapsed").textContent = "Buffering…";
    $("depth").textContent = "";
    return;
  }
  if (cursor !== null) {
    cursor = Math.max(oldest, Math.min(cursor, newest));
  }
  const t = cursor ?? newest;
  const slider = $("scrub");
  slider.min = oldest;
  slider.max = newest;
  slider.value = t;
  slider.style.setProperty(
    "--progress",
    (newest > oldest ? (100 * (t - oldest)) / (newest - oldest) : 100) + "%",
  );
  $("elapsed").textContent =
    format(t) + " UTC" + (cursor === null ? "" : " · −" + duration(newest - t));
  $("depth").textContent = duration(newest - oldest) + " buffered";
  $("play").setAttribute(
    "aria-label",
    playing ? "Pause replay" : "Play replay",
  );
  $("play").classList.toggle("playing", playing);
  $("goLive").textContent = cursor === null ? "Live" : "Go live";
  $("goLive").classList.toggle("onAir", cursor === null);
  replayCamera();
  data = frameAt(frames, cursor, cadence);
  draw();
}
function seek(t, play = false) {
  if (!frames.length) {
    return;
  }
  cursor = t;
  playing = play;
  stamp = performance.now();
  display();
  status();
}
$("scrub").oninput = (e) => seek(+e.target.value);
$("back").onclick = () => seek((cursor ?? +$("scrub").max) - 15000);
$("goLive").onclick = () => seek(null);
$("play").onclick = () => seek(cursor ?? frames[0].now, !playing);

setInterval(() => {
  if (!playing) {
    return;
  }
  const t = cursor + (performance.now() - stamp) * Number($("rate").value);
  if (t >= +$("scrub").max) {
    seek(null);
  } else {
    seek(t, true);
  }
}, 200);
setInterval(capture, 1000);
function accept(result) {
  feedState = {
    providers: result.providers,
    minutes: result.minutes,
    cadence: result.refreshSeconds,
    status: result.status,
    oldest: result.oldest,
    latest: result.latest,
  };
  alertText = "";
  message = "";
  const since = frames.at(-1)?.now || 0;
  cadence = result.refreshSeconds;

  minutes = result.minutes;
  $("minutes").value = minutes;
  alertText = result.status;
  if (!result.latest || result.latest < since) {
    frames.length = 0;
    cursor = null;
    playing = false;
    replayCamera();
  }
  frames = replayWindow(frames, result);
  if (!frames.length) {
    data = { now: 0, ac: [] };
    draw();
    cursor = null;
    playing = false;
    replayCamera();
  }
  display();

  status();
}
function fail(error) {
  alertText = error;
  status();
}
function status() {
  $("clock").textContent = format(Date.now()) + " UTC";
  if (!data) {
    return;
  }
  const age = Math.max(0, Math.round((Date.now() - data.now) / 1000));
  const stale = age > cadence + 10;
  if (!data.now) {
    $("status").textContent = alertText || "Connecting…";
    return;
  }
  $("status").textContent =
    cursor !== null
      ? (data.gap
          ? "Gap in recording"
          : "Replay · " + format(cursor) + " UTC") +
        (alertText ? " · " + alertText : "")
      : alertText ||
        (message
          ? message
          : (stale ? "Stale" : "● Live") + " · " + age + "s ago");
  $("status").title = data.sources?.join(" + ") ?? "";
  $("status").style.color =
    cursor !== null || alertText || message || stale ? "#ffd09d" : "#9ce8ce";
}
function tick() {
  status();
  const mode = $("mode").value;
  if (mode === "sample") {
    return;
  }
  if (
    !document.hidden &&
    !playing &&
    data &&
    !$("marks").matches(":active") &&
    !$("list").matches(":active")
  ) {
    display();
  }
}
async function switchMode(mode) {
  const el = $("mode");
  el.value = mode;
  $("timeline").hidden = mode === "sample";
  cursor = null;
  playing = false;
  frames.length = 0;
  replayCamera();
  alertText = "";
  message = "";
  data = { now: 0, ac: [] };
  draw();
  if (mode === "sample") {
    try {
      const result = await fetch("/sample.json").then((r) => r.json());
      if (el.value !== mode) {
        return;
      }
      data = result;
      message = "Demo flights";
      draw();
      status();
    } catch (e) {
      fail(e.message);
    }
  }
}
window.mountFusion({
  mode: $("mode").value,
  since: (feed) => ($("mode").value === feed ? frames.at(-1)?.now || 0 : 0),
  switchMode,
  accept,
  fail,
});
setInterval(tick, 1000);
tick();

function clear() {
  clearShots();
  $("movie").style.visibility = "";
  $("replayImage").hidden = true;
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  $("movie").pause();
  $("movie").srcObject = null;
  $("movie").removeAttribute("src");
  $("movie").load();
  if (blob) {
    URL.revokeObjectURL(blob);
  }
  blob = null;
}
function show(video, title, description) {
  placing = null;

  $("photo").hidden = video;
  $("movie").hidden = !video;
  $("badge").textContent = title;
  $("source").textContent = description;
  draw();
}
$("night").onclick = () => {
  clear();
  setSkyMedia("2024-01-01T06:00:00");
  restore({ ...ui, stars: true });
  dirty("Night preview");
  $("photo").src = "night.svg";
  show(false, "Night sky", "Simulated landscape");
};
$("reset").onclick = () => {
  clear();
  setSkyMedia("2024-01-01T00:00:00");
  $("photo").src = "alpine.svg";
  show(false, "Sunset", "Simulated landscape");
};
$("browse").onclick = () => $("file").click();
$("file").onchange = () => {
  const f = $("file").files[0];
  if (!f) {
    return;
  }
  clear();
  blob = URL.createObjectURL(f);
  const dt = f.name.match(/(20\d\d)(\d\d)(\d\d)_(\d\d)(\d\d)(\d\d)/);
  setSkyMedia(
    dt && !f.type.startsWith("video/")
      ? dt[1] +
          "-" +
          dt[2] +
          "-" +
          dt[3] +
          "T" +
          dt[4] +
          ":" +
          dt[5] +
          ":" +
          dt[6]
      : null,
  );
  const video = f.type.startsWith("video/");
  $(video ? "movie" : "photo").src = blob;
  show(video, video ? "Recorded video" : "Saved image", f.name);
  $("file").value = "";
};
$("webcam").onclick = async () => {
  try {
    const granted = await navigator.mediaDevices.getUserMedia({
      video: true,
      audio: false,
    });
    granted.getTracks().forEach((t) => t.stop());
    const devices = (await navigator.mediaDevices.enumerateDevices()).filter(
      (d) => d.kind === "videoinput",
    );
    $("device").replaceChildren(
      ...devices.map(
        (d, i) => new Option(d.label || "Camera " + (i + 1), d.deviceId),
      ),
    );
    $("deviceHelp").textContent =
      "Using calibration for " +
      $("camera").value +
      ". Changing input does not change calibration.";
    $("devices").showModal();
  } catch (e) {
    alert("Webcam unavailable. " + e.message);
  }
};
$("cancelDevice").onclick = () => $("devices").close();
$("useDevice").onclick = async () => {
  try {
    const cam = await navigator.mediaDevices.getUserMedia({
      video: { deviceId: { exact: $("device").value }, width: { ideal: 3840 } },
      audio: false,
    });
    $("devices").close();
    clear();
    setSkyMedia(null);
    stream = cam;
    $("movie").srcObject = cam;
    show(true, "Webcam", cam.getVideoTracks()[0].label);
    await $("movie").play();
  } catch (e) {
    alert("Webcam unavailable. " + e.message);
  }
};
for (const id of ["photo", "movie"]) {
  $(id).onerror = () => {
    $("source").textContent = "Cannot open this format. Try JPEG or H.264 MP4.";
  };
}
$("expand").onclick = () =>
  document.fullscreenElement
    ? document.exitFullscreen()
    : $("scene").requestFullscreen();
$("replayImage").onload =
  $("photo").onload =
  $("movie").onloadedmetadata =
    draw;
const renderMap = createMap(
  (angle) => {
    cfg.heading = angle;
    dirty("Map heading");
    controls();
    draw();
  },
  (id) => {
    selected = id;
    draw();
  },
  (lines) => {
    const next = lines.at(-1);
    if (
      viewReady &&
      next &&
      next !== sightlines.at(-1) &&
      lines.length > sightlines.length
    ) {
      selected = null;
      if (next.dist != null) {
        $("inspect").value = (Math.min(ui.range, next.dist) * factor()).toFixed(
          1,
        );
      }
    }
    sightlines = lines;
    $("lineActions").hidden = !lines.length;
    for (const id of ["clearLines", "undoLine"]) {
      $(id).disabled = !lines.length;
    }
    remember();
    requestAnimationFrame(draw);
  },
  session?.map,
  remember,
);
function clickBearing(e, view) {
  if (
    $("scene").classList.contains("clean") ||
    !ui.bearings ||
    e.target.closest("button,.peak,.placing") ||
    e.target.id === "expand"
  ) {
    return;
  }
  const rect = imagePoint(e.clientX, e.clientY),
    { x, y } = rect;
  if (
    x < 0 ||
    y < 0 ||
    x > rect.width ||
    y > rect.height ||
    (e.target.id === "movie" && y > rect.height - 52)
  ) {
    return;
  }
  const r = unproject(view, x, y, rect.width, rect.height);
  if (r) {
    renderMap.addRay(r);
  }
}
$("undoImage").onclick = () => $("undoLine").click();
$("clearImage").onclick = () => $("clearLines").click();
if (session?.night) {
  setSkyMedia("2024-01-01T06:00:00");
  $("photo").src = "night.svg";
  show(false, "Night sky", "Simulated landscape");
  $("skyMode").value = session.fields.skyMode;
}
renderMap(cfg, [], null);
viewReady = true;
for (const event of ["click", "input", "change"]) {
  document.addEventListener(event, remember, true);
}
window.addEventListener("pagehide", saveView);
$("resetView").onclick = () => {
  if (
    !confirm(
      "Clear local alignment edits, filters and bearing lines? Saved profiles stay intact.",
    )
  ) {
    return;
  }
  viewReady = false;
  localStorage.removeItem(storageKey);
  localStorage.removeItem("skywatch.providers.v1");
  localStorage.removeItem("skywatch.audio.v1");
  localStorage.removeItem("skywatch.arrivals.v1");
  location.reload();
};
$("debug").onclick = () => {
  const now = Date.now();
  const { scene, decisions, frame } = lastRender ?? {};
  const settings = {
    ...scene,
    clean: $("scene").classList.contains("clean"),
    placing: placing !== null,
  };
  const aircraft =
    frame?.ac.map((a, i) => explain(a, decisions[i], settings)) ?? [];
  downloadDebug({
    version: 1,
    audio: audioAlerts.state(),
    created: new Date(now).toISOString(),
    camera: {
      name: $("camera").value,
      profile: calibration.profiles[activeProfile].name,
      cfg,
      points,
      method,
      editing: settings.placing,
      media: $("badge").textContent,
      videoTime: $("photo").hidden ? $("movie").currentTime : null,
    },
    viewport: {
      w: scene?.w,
      h: scene?.h,
      frame: scene?.view.frame,
      dpr: devicePixelRatio,
      fullscreen: !!document.fullscreenElement,
    },
    workspace: workspace.state,
    display: ui,
    overlaysHidden: settings.clean,
    selected,
    lines: sightlines,
    map: renderMap.snapshot(),
    inspect: $("inspect").value,
    sky: { mode: $("skyMode").value, date: $("skyDate").value },
    traffic: {
      mode: $("mode").value,
      feedState,
      status: $("status").textContent,
      frameTime: frame?.now,
      displayTime: scene?.time,
      cursor,
      playing,
      rate: $("rate").value,
      predicted: scene?.prediction,
      gap: frame?.gap ?? false,
    },
    aircraft,
    history: replayReports(frames),
  });
  $("debug").classList.add("downloaded");
  setTimeout(() => $("debug").classList.remove("downloaded"), 1200);
};
new ResizeObserver(draw).observe($("scene"));
draw();
