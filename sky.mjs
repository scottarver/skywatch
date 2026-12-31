import catalog from "./catalog.json" with { type: "json" };
import { reference } from "./geometry.mjs";
import { ui } from "./layers.mjs";
const A = globalThis.Astronomy,
  $ = (id) => document.getElementById(id);
const utcFormat = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "UTC",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});
const local = (t) => utcFormat.format(t).replace(" ", "T");
function toUTC(s) {
  const target = Date.parse(s + "Z");
  if (!Number.isFinite(target)) {
    return NaN;
  }
  let t = target;
  for (let i = 0; i < 3; i++) {
    t += target - Date.parse(local(t) + "Z");
  }
  return t;
}
let media = "2024-01-01T00:00:00",
  key = "",
  objects = [],
  available = [];
export function setSkyMedia(s) {
  media = s;
  $("skyMode").value = media ? "media" : "live";
  $("skyMode").options[0].disabled = !media;
}
export function setupSky(redraw, mark) {
  $("skyDate").onchange = () => {
    $("skyMode").value = "custom";
    redraw();
  };
  $("skyMode").onchange = () => redraw();
  $("markSky").onclick = () => {
    const obj = available[+$("celestial").value];
    if (obj) {
      mark({ ...obj, when: $("skyDate").value });
    }
  };
}
function positions(c, time) {
  const next = [
    Math.floor(time / 1000),
    c.lat,
    c.lon,
    c.height,
    ui.mag,
    ui.refract,
  ].join("/");
  if (next === key) {
    return objects;
  }
  key = next;
  const date = new Date(time),
    observer = new A.Observer(c.lat, c.lon, c.height);
  const rot = A.Rotation_EQJ_HOR(date, observer),
    ref = ui.refract ? "normal" : "";
  objects = [];
  for (const name of ["Sun", "Moon"]) {
    const eq = A.Equator(name, date, observer, true, true),
      hor = A.Horizon(date, observer, eq.ra, eq.dec, ref);
    objects.push({ name, az: hor.azimuth, el: hor.altitude, disc: true });
  }
  for (const [id, name, mag, ra, dec] of catalog) {
    if (mag > ui.mag) {
      break;
    }
    const v = A.VectorFromSphere(new A.Spherical(dec, ra, 1), date);
    const hor = A.HorizonFromVector(A.RotateVector(rot, v), ref);
    if (hor.lat >= 0) {
      objects.push({
        name: name || "HIP " + id,
        mag,
        az: hor.lon,
        el: hor.lat,
      });
    }
  }
  return objects;
}
export function sky(c, ctx, w, h, playhead) {
  if (!ui.sunMoon && !ui.stars) {
    return;
  }
  const mode = $("skyMode").value;
  const t =
    mode === "media"
      ? toUTC(media)
      : mode === "custom"
        ? toUTC($("skyDate").value)
        : playhead;
  if (!Number.isFinite(t)) {
    return;
  }
  if (mode !== "custom" && document.activeElement !== $("skyDate")) {
    $("skyDate").value = local(t);
  }
  const results = positions(c, t);
  available = [];
  ctx.save();
  ctx.font = "600 " + ui.camSize + "px Segoe UI";
  ctx.textAlign = "left";
  ctx.lineWidth = 1.5;
  const used = [];
  for (const obj of results) {
    if (obj.disc ? !ui.sunMoon : !ui.stars) {
      continue;
    }
    const p = reference(c, [obj.az, obj.el], w, h);
    if (!p.visible || obj.el < 0) {
      continue;
    }
    available.push(obj);
    const radius = obj.disc
      ? Math.max(6, (w * 0.26) / c.fov)
      : Math.max(1.7, 4.8 - 0.58 * obj.mag);
    const color =
      obj.name === "Sun"
        ? "#ffc757"
        : obj.name === "Moon"
          ? "#bddeff"
          : "#cffbff";
    ctx.beginPath();
    ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
    ctx.strokeStyle = "#0a243d";
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = color;
    ctx.stroke();
    if (ui.starNames || obj.disc) {
      const text =
        obj.name +
        (ui.skyAngles
          ? " " + obj.az.toFixed(1) + "° / " + obj.el.toFixed(1) + "°"
          : "");
      const size = ctx.measureText(text).width + 10;
      const x = Math.max(0, Math.min(w - size, p.x + radius + 5)),
        y = Math.min(h - 12, Math.max(14, p.y));
      if (
        used.some(
          (b) =>
            x < b.x + b.size &&
            x + size > b.x &&
            Math.abs(y - b.y) < ui.camSize + 7,
        )
      ) {
        continue;
      }
      used.push({ x, y, size });
      ctx.fillStyle = "rgba(9,21,38," + ui.opacity / 100 + ")";
      ctx.fillRect(x, y - ui.camSize / 2 - 4, size, ui.camSize + 8);
      ctx.fillStyle = color;
      ctx.fillText(text, x + 5, y + ui.camSize * 0.34);
    }
  }
  ctx.restore();
  $("skyInfo").textContent =
    available.length +
    " in view · " +
    results
      .slice(0, 2)
      .map((o) => o.name + " " + o.el.toFixed(1) + "° alt")
      .join(" · ");
  const list = $("celestial"),
    names = available.map((o) => o.name).join("/");
  if (list.dataset.names !== names) {
    const old = list.selectedOptions[0]?.text;
    list.replaceChildren(...available.map((o, i) => new Option(o.name, i)));
    if (old && available.some((o) => o.name === old)) {
      list.selectedIndex = available.findIndex((o) => o.name === old);
    }
    list.dataset.names = names;
  }
  $("markSky").disabled = !available.length;
}
