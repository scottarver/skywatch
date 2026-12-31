import { ui, landmark, planeText, distance } from "./layers.mjs";
import { local, peaks, summitLine, landmarkState } from "./geometry.mjs";
const $ = (id) => document.getElementById(id);
const rad = Math.PI / 180;
// Follow a WGS84 geodesic, integrating latitude, longitude and azimuth at 500 m intervals.
function destination(c, heading, meters) {
  let p = c.lat * rad,
    l = c.lon * rad,
    a = heading * rad;
  const count = Math.ceil(meters / 500),
    step = meters / count;
  for (let i = 0; i < count; i++) {
    const d = 1 - 0.00669437999 * Math.sin(p) ** 2,
      N = 6378137 / Math.sqrt(d),
      M = (N * (1 - 0.00669437999)) / d;
    l += (step * Math.sin(a)) / (N * Math.cos(p));
    a += (step * Math.sin(a) * Math.tan(p)) / N;
    p += (step * Math.cos(a)) / M;
  }
  return [p / rad, l / rad];
}
export function createMap(apply, select, onLines, saved, remember) {
  const map = L.map("map", {
    scrollWheelZoom: false,
    preferCanvas: true,
    zoomSnap: 0.25,
  });
  const tile = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
  });
  tile.on("tileerror", () => {
    $("tileStatus").textContent = "Some map tiles unavailable.";
  });
  tile.addTo(map);
  const base = L.layerGroup().addTo(map),
    lines = L.layerGroup().addTo(map),
    traffic = L.layerGroup().addTo(map);
  const targets = saved?.targets ?? [],
    hillNumbers = L.layerGroup();
  const syncHillLabels = () => {
    if (map.getZoom() >= 6) {
      hillNumbers.addTo(map);
    } else {
      hillNumbers.remove();
    }
  };
  map.on("zoomend", syncHillLabels);
  let cfg,
    key,
    source,
    view = "mapHome",
    fitKey;
  function measure(pt) {
    const [e, n] = local(cfg, pt.lat, pt.lng, pt.height || 0);
    const angle = (Math.atan2(e, n) / rad + 360) % 360;
    return {
      angle,
      offset: ((angle - cfg.heading + 540) % 360) - 180,
      dist: Math.hypot(e, n) / 1852,
    };
  }
  const presets = ["mapHome", "mapHills", "sectorView", "allPlanes"];
  function setView(next) {
    view = next;
    for (const name of presets) {
      const active = name === next;
      $(name).setAttribute("aria-pressed", String(active));
      $(name).style.borderColor = active ? "#85fadb" : "";
    }
  }
  function fitView() {
    if (!view || !cfg) {
      return;
    }
    const full = view === "allPlanes",
      sector = view === "sectorView";
    const ends =
      full || sector
        ? Array.from({ length: 73 }, (_, i) =>
            destination(
              cfg,
              sector ? cfg.heading + cfg.fov * (i / 72 - 0.5) : i * 5,
              1852 * ui.range,
            ),
          )
        : (view === "mapHills" ? peaks.slice(4, 10) : peaks.slice(0, 4)).map(
            (p) => p.slice(1, 3),
          );
    map.fitBounds([source, ...ends], {
      padding:
        full || sector ? [26, 26] : view === "mapHills" ? [60, 50] : [120, 85],
      maxZoom: 13,
      animate: false,
    });
  }
  function label(text) {
    const span = document.createElement("span");
    span.textContent = text;
    return span;
  }
  function describe(pt) {
    const m = measure(pt);
    return (
      m.angle.toFixed(2) +
      "° T · " +
      distance(m.dist) +
      " · " +
      Math.abs(m.offset).toFixed(2) +
      "° " +
      (m.offset < 0 ? "left" : "right")
    );
  }
  function redraw() {
    lines.clearLayers();
    $("measurements").replaceChildren();
    const rays = [];
    targets.forEach((t, i) => {
      const color = ["#d5471c", "#6641c1", "#007fa1", "#ab3074"][i % 4];
      const end = t.ray
        ? destination(cfg, t.ray.bearing, 1852 * ui.range)
        : [t.lat, t.lng];
      const { angle, dist } = t.ray
        ? { angle: t.ray.bearing, dist: ui.range }
        : measure(t);
      rays.push({
        angle,
        color,
        index: i + 1,
        elevation: t.ray?.elevation,
        dist: t.ray ? null : dist,
      });
      const route = [source];
      for (let j = 1; j < 16; j++) {
        route.push(destination(cfg, angle, (dist * 1852 * j) / 16));
      }
      if (ui.bearings) {
        L.polyline([...route, end], {
          color,
          weight: 3,
          interactive: false,
        }).addTo(lines);
      }
      if (ui.bearings) {
        L.circleMarker(end, {
          color: "#fff",
          fillColor: color,
          fillOpacity: 1,
          radius: 6,
          weight: 2,
        })
          .bindTooltip(label(i + 1 + " · " + angle.toFixed(2) + "°"), {
            permanent: true,
            direction: "right",
          })
          .addTo(lines);
      }
      const row = document.createElement("div"),
        name = document.createElement("span");
      name.textContent = t.ray
        ? i +
          1 +
          "  Webcam · " +
          angle.toFixed(2) +
          "° true · elevation " +
          t.ray.elevation.toFixed(2) +
          "° · distance unknown"
        : i +
          1 +
          "  " +
          (t.name || t.lat.toFixed(5) + ", " + t.lng.toFixed(5)) +
          "  ·  " +
          describe(t);
      name.style.borderLeft = "4px solid " + color;
      row.append(name);
      for (const [title, fn] of [
        ["Use as heading", () => apply(angle)],
        [
          "Remove",
          () => {
            targets.splice(i, 1);
            redraw();
          },
        ],
      ]) {
        const button = document.createElement("button");
        button.textContent = title;
        button.onclick = fn;
        row.append(button);
      }
      $("measurements").append(row);
    });
    onLines(rays);
  }
  function add(pt) {
    if (measure(pt).dist < 0.001) {
      return;
    }
    targets.push(pt);
    redraw();
  }
  map.on("click", (e) => {
    if (ui.bearings) {
      add(e.latlng);
    }
  });
  map.on("mousemove", (e) => {
    $("pointer").textContent = describe(e.latlng);
  });
  $("undoLine").onclick = () => {
    targets.pop();
    redraw();
  };
  $("clearLines").onclick = () => {
    targets.length = 0;
    redraw();
  };
  for (const name of presets) {
    $(name).onclick = () => {
      setView(name);
      remember();
      fitView();
    };
  }
  if (saved?.view === null) {
    map.setView(saved.center, saved.zoom, { animate: false });
  }
  setView(
    saved?.view === null
      ? null
      : presets.includes(saved?.view)
        ? saved.view
        : view,
  );
  map.on("moveend", remember);
  map.on("dragstart", () => setView(null));
  map.on("zoomstart", (e) => {
    if (e.originalEvent) {
      setView(null);
    }
  });
  $("map").addEventListener(
    "click",
    (e) => {
      if (e.target.closest(".leaflet-control-zoom")) {
        setView(null);
      }
    },
    true,
  );
  $("summit").onclick = () => {
    const [name, lat, lng, height] = peaks[0];
    add({ name, lat, lng, height });
  };
  new ResizeObserver(() => {
    map.invalidateSize();
    fitView();
  }).observe($("map"));
  function render(c, planes, id) {
    cfg = c;
    source = [c.lat, c.lon];
    const next = JSON.stringify([c, ui]);
    if (next !== key) {
      key = next;
      base.clearLayers();
      hillNumbers.clearLayers();
      const boundsKey = JSON.stringify([
        c.lat,
        c.lon,
        c.heading,
        c.fov,
        ui.range,
      ]);
      if (boundsKey !== fitKey) {
        fitKey = boundsKey;
        fitView();
      }
      L.circle(source, {
        radius: ui.range * 1852,
        weight: 1.5,
        color: "#11675e",
        fill: false,
        interactive: false,
      }).addTo(base);
      if (ui.depth) {
        const line = summitLine(c);
        const cross = Array.from({ length: 41 }, (_, i) => {
          const side = (i - 20) * 6000;
          const heading = line.angle + Math.atan2(side, line.length) / rad;
          let range = Math.hypot(side, line.length);
          let point;
          for (let j = 0; j < 3; j++) {
            point = destination(c, heading, range);
            range -=
              (line.offset({ lat: point[0], lon: point[1] }) * range) /
              line.length;
          }
          return point;
        });
        L.polyline(cross, {
          color: "#943b05",
          weight: 3,
          dashArray: "5 5",
          interactive: false,
        }).addTo(base);
      }
      const boundary = [source];
      for (let i = -20; i <= 20; i++) {
        boundary.push(
          destination(c, c.heading + (c.fov * i) / 40, 1852 * ui.range),
        );
      }
      if (ui.mapSector) {
        L.polygon(boundary, {
          color: "#11675e",
          fillColor: "#27b693",
          weight: 1.5,
          fillOpacity: 0.13,
          interactive: false,
        }).addTo(base);
      }
      if (ui.mapSector) {
        L.polyline(
          Array.from({ length: 31 }, (_, i) =>
            destination(c, c.heading, (1852 * ui.range * i) / 30),
          ),
          {
            color: "#084e55",
            weight: 2.5,
            dashArray: "8 6",
            interactive: false,
          },
        ).addTo(base);
      }
      L.circleMarker(source, {
        color: "white",
        weight: 2,
        fillColor: "#073842",
        fillOpacity: 1,
        radius: 7,
        interactive: false,
      })
        .bindTooltip("Camera", { permanent: true, direction: "left" })
        .addTo(base);
      peaks.forEach(([name, lat, lng, height], j) => {
        if (
          ui.disabled.includes(j) ||
          !(j < 4 ? ui.mapPeaks : j < 10 ? ui.mapHills : ui.mapPois)
        ) {
          return;
        }
        const pt = { name: j + 1 + " · " + name, lat, lng, height };
        const state = landmarkState(c, j);
        const dot = L.circleMarker([lat, lng], {
          radius: 5,
          color: "#412704",
          fillColor: ui.depth ? state.color : "#8de3ff",
          dashArray: state.hidden ? "2 2" : null,
          weight: 1.5,
          fillOpacity: 1,
          bubblingMouseEvents: false,
        }).addTo(base);
        const { angle, dist } = measure(pt);
        const text = landmark(j, { bearing: angle, dist }, "map");
        const side = [-1, -1, -1, -1, 1, 1, -1, -1, -1, 1, 1, 1, 1, -1][j];
        const y = [4, -22, 28, -55, 0, 16, -12, 20, -12, 0, 6, -18, -10, 0][j];
        L.tooltip({
          permanent: true,
          direction: side === 1 ? "right" : "left",
          className:
            "hillNumber" +
            (state.hidden ? " occluded" : "") +
            (ui.depth
              ? j === 0
                ? ""
                : state.side === "Camera side"
                  ? " near"
                  : " far"
              : ""),
          offset: [side * 4, y],
        })
          .setLatLng([lat, lng])
          .setContent(label(text))
          .addTo(hillNumbers);
        dot.bindTooltip(
          label(
            pt.name +
              " · " +
              state.side +
              (state.hidden ? " · Terrain hidden" : "") +
              " · " +
              Math.round(height) +
              " m",
          ),
        );
        dot.on("click", () => add(pt));
      });
      syncHillLabels();
      $("bearing").textContent =
        c.heading.toFixed(2) + "° T · " + c.fov.toFixed(2) + "° FOV";
      redraw();
    }
    traffic.clearLayers();
    const target = planes.find((p) => p.id === id);
    if (target && ui.bearings) {
      L.polyline([source, [target.lat, target.lon]], {
        color: "#274c94",
        weight: 3,
        interactive: false,
      }).addTo(traffic);
    }
    if (!ui.mapPlanes) {
      return;
    }
    const occupied = [...$("map").querySelectorAll(".hillNumber")].map((tag) =>
      tag.getBoundingClientRect(),
    );
    const outer = $("map").getBoundingClientRect();
    for (const p of planes) {
      const point = [p.lat, p.lon];
      const layer = L.circleMarker(point, {
        radius: id === p.id ? 8 : p.visible ? 5 : 3.5,
        color: "white",
        weight: 1,
        fillOpacity: 0.95,
        fillColor: ui.depth
          ? p.beyond
            ? "#cf5f0c"
            : "#007c69"
          : p.visible
            ? "#006c58"
            : "#344563",
        bubblingMouseEvents: false,
      });
      const text = planeText(p, "map").join(" · ");
      const pos = map.latLngToContainerPoint(point);
      const width = text.length * ui.mapSize * 0.63 + 18;
      const top = outer.top + pos.y - ui.mapSize;
      const direction = ["right", "left"].find((dir) => {
        const left = outer.left + pos.x + (dir === "right" ? 10 : -10 - width);
        const rect = {
          left,
          right: left + width,
          top,
          bottom: top + ui.mapSize * 2,
        };
        if (
          left < outer.left ||
          rect.right > outer.right ||
          top < outer.top ||
          rect.bottom > outer.bottom
        ) {
          return false;
        }
        if (
          occupied.some(
            (b) =>
              rect.left < b.right &&
              rect.right > b.left &&
              rect.top < b.bottom &&
              rect.bottom > b.top,
          )
        ) {
          return false;
        }
        if (text) {
          occupied.push(rect);
        }
        return true;
      });
      layer.bindTooltip(label(text || p.name), {
        direction: direction || "auto",
        className:
          "flightLabel" + (ui.depth ? (p.beyond ? " far" : " near") : ""),
        permanent: (!!text && !!direction) || id === p.id,
      });
      layer.on("click", () => {
        select(p.id === id ? null : p.id);
      });
      layer.addTo(traffic);
    }
  }

  render.snapshot = () => ({
    view,
    targets,
    center: map.getCenter(),
    zoom: map.getZoom(),
  });
  render.addPoint = add;
  render.addRay = (ray) => {
    targets.push({ ray });
    redraw();
  };
  return render;
}
