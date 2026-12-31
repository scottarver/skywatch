"use strict";
const fs = require("node:fs");
const path = require("node:path");
const settings = path.join(__dirname, "spool.json");
const config = JSON.parse(fs.readFileSync(settings, "utf8"));
const providers = require("./providers.cjs");
function validateMinutes(value) {
  if (!Number.isInteger(value) || value < 1 || value > 30) {
    throw new RangeError("Choose 1–30 minutes");
  }
  return value;
}
function normalize({ now, ac }) {
  if (!Number.isSafeInteger(now) || !Array.isArray(ac)) {
    throw new TypeError("Invalid aircraft response");
  }
  const aircraft = ac.filter(
    (a) =>
      typeof a?.hex === "string" &&
      Number.isFinite(a.lat) &&
      Number.isFinite(a.lon) &&
      a.alt_baro !== "ground" &&
      Number.isFinite(a.alt_geom ?? a.alt_baro),
  );
  return { now, ac: aircraft };
}
const started = Date.now();
function requestStats(stats, now) {
  const { total, errors, limited, times } = stats;
  return {
    total,
    errors,
    limited,
    rpm: times.filter((t) => t > now - 60000).length,
    started,
  };
}
class Feed {
  stats = { total: 0, errors: 0, limited: 0, times: [] };

  frames = [];
  next = 0;
  manualAfter = 0;
  checked = 0;
  pending = null;
  status = "";
  constructor(provider, fetcher = fetch) {
    this.provider = provider;
    this.fetcher = fetcher;
  }
  trim(minutes) {
    const cutoff = Date.now() - minutes * 60000;
    while (this.frames.length && this.frames[0].now < cutoff) {
      this.frames.shift();
    }
  }
  async poll(manual = false) {
    if (this.pending) {
      return this.pending;
    }
    if (Date.now() < (manual ? this.manualAfter : this.next)) {
      return;
    }
    this.manualAfter = Date.now() + 2000;
    this.next = Date.now() + config.refreshSeconds * 1000;
    this.pending = this.update()
      .catch((e) => {
        this.status = e.message;
      })
      .finally(() => {
        this.checked = Date.now();
        this.pending = null;
      });
    return this.pending;
  }
  async update() {
    const { name, url, missing, decode, headers } = this.provider;
    if (missing) {
      throw Error(name + " needs " + missing);
    }
    const now = Date.now();
    this.stats.times = this.stats.times.filter((t) => t > now - 60000);
    this.stats.times.push(now);
    this.stats.total++;
    try {
      await this.request({ name, url, headers, decode });
    } catch (e) {
      this.stats.errors++;
      throw e;
    }
  }
  async request({ name, url, headers, decode }) {
    const r = await this.fetcher(url, {
      signal: AbortSignal.timeout(9000),
      headers: { "Accept-Encoding": "gzip", ...headers },
      redirect: "error",
    });
    if (!r.ok) {
      if (r.status === 429) {
        this.stats.limited++;
      }
      if (r.status === 403 || r.status === 429) {
        this.manualAfter = this.next =
          Date.now() +
          1000 *
            Math.max(
              config.refreshSeconds,
              Number(r.headers.get("retry-after")) || 1800,
            );
      }
      throw Error(name + " HTTP " + r.status);
    }
    const payload = this.provider.parse
      ? await this.provider.parse(r)
      : await r.json();
    const frame = normalize(decode ? decode(payload) : payload);
    if (frame.now > (this.frames.at(-1)?.now ?? 0)) {
      this.frames.push(frame);
    }
    this.status = "";
  }
}
// Retain one coherent position and velocity per aircraft, ranked by fix time.
function fuse(sources) {
  const now = Math.max(...sources.map((f) => f.now));
  const aircraft = new Map();
  for (const frame of sources) {
    for (const a of frame.ac) {
      const hex = a.hex.trim().toLowerCase();
      const fixTime =
        a.fixTime ?? frame.now - Math.round(1000 * (a.seen_pos ?? a.seen ?? 0));
      if (
        !hex ||
        !Number.isFinite(fixTime) ||
        now - fixTime > 45000 ||
        fixTime > now + 2000
      ) {
        continue;
      }
      const current = aircraft.get(hex);
      const latest = !current || fixTime > current.fixTime;
      const winner = latest
        ? {
            ...a,
            hex,
            fixTime,
            seen_pos: Math.max(0, (now - fixTime) / 1000),
            source: frame.source,
          }
        : current;
      const other = latest ? current : a;
      for (const field of ["flight", "r", "t"]) {
        if (!winner[field]?.trim() && other?.[field]) {
          winner[field] = other[field];
        }
      }
      aircraft.set(hex, winner);
    }
  }
  return {
    now,
    ac: [...aircraft.values()],
    sources: sources.map((f) => f.source),
  };
}
class Fusion extends Feed {
  constructor(inputs) {
    super({ name: "Fusion" });
    this.inputs = inputs;
  }
  async update() {
    await this.refreshInputs();
  }
  async refreshInputs(target) {
    const requested =
      target && target !== "all"
        ? this.inputs.filter((f) => f === target)
        : this.inputs;
    await Promise.all(requested.map((f) => f.poll(Boolean(target))));
    this.combine();
  }
  combine() {
    const sources = [],
      missing = [];
    for (const feed of this.inputs) {
      feed.trim(config.minutes);
      const frame = feed.frames.at(-1);
      const name = feed.provider.name;
      if (!frame || Math.abs(Date.now() - frame.now) > 45000 || feed.status) {
        missing.push(name);
        continue;
      }
      sources.push({ ...frame, source: name });
    }
    this.status = missing.length ? missing.join(", ") + " unavailable" : "";
    if (!sources.length) {
      return;
    }
    if (sources.every((s) => s.now <= (this.frames.at(-1)?.now ?? 0))) {
      return;
    }
    const frame = fuse(sources);
    if (frame.now > (this.frames.at(-1)?.now ?? 0)) {
      this.frames.push(frame);
    }
  }
}
// Retention runs locally, even when nobody is watching. Only reads can poll.
setInterval(() => {
  for (const feed of Object.values(feeds)) {
    feed.trim(config.minutes);
  }
  trimCamera(Date.now());
}, 10000).unref();
const ids = Object.keys(providers);
const feeds = Object.fromEntries(
  ids.map((id) => [id, new Feed(providers[id])]),
);
function available(id) {
  return !providers[id].missing;
}
const defaults = ids.filter((id) => available(id) && providers[id].enabled);
feeds.fusion = new Fusion(defaults.map((id) => feeds[id]));
function providerStates() {
  return ids.map((id) => {
    const feed = feeds[id],
      frame = feed.frames.at(-1);
    return {
      id,
      name: providers[id].name,
      enabled: defaults.includes(id),
      available: available(id),
      checked: feed.checked,
      stats: requestStats(feed.stats, Date.now()),
      now: frame?.now ?? 0,
      count: frame?.ac.length ?? 0,
      error: feed.status,
      manualAfter: feed.manualAfter,
    };
  });
}
async function read(id, since, refresh) {
  if (id.startsWith("set.")) {
    const chosen = id === "set.default" ? defaults : id.split(".").slice(1);
    const active = ids.filter((k) => chosen.includes(k) && available(k));
    if (!active.length) {
      active.push(...defaults);
    }
    id = "set." + active.join(".");
    feeds[id] ??= new Fusion(active.map((k) => feeds[k]));
    if (refresh && refresh !== "all" && !active.includes(refresh)) {
      throw Error("Inactive feed");
    }
  }
  if (!Object.hasOwn(feeds, id)) {
    throw Error("Unknown feed");
  }
  const feed = feeds[id];
  if (feed instanceof Fusion && id.startsWith("set.")) {
    // The shared provider instances own cadence, backoff and concurrent reads.
    await feed.refreshInputs(
      refresh === "all" ? "all" : refresh ? feeds[refresh] : null,
    );
  } else {
    await feed.poll();
  }
  feed.trim(config.minutes);
  const { frames, status } = feed;
  if (since > (frames.at(-1)?.now ?? 0)) {
    since = 0;
  }
  return {
    minutes: config.minutes,
    provider: feed.provider.name,
    providers: providerStates(),
    refreshSeconds: config.refreshSeconds,
    status,
    oldest: frames[0]?.now ?? 0,
    latest: frames.at(-1)?.now ?? 0,
    frames: frames.filter((f) => f.now > since),
  };
}
function resize(minutes) {
  validateMinutes(minutes);
  const next = { ...config, minutes };
  fs.writeFileSync(settings + ".tmp", JSON.stringify(next, null, 2) + "\n");
  fs.renameSync(settings + ".tmp", settings);
  config.minutes = minutes;
  trimCamera(Date.now());
  for (const feed of Object.values(feeds)) {
    feed.trim(minutes);
  }
}
validateMinutes(config.minutes);
if (
  !Number.isInteger(config.refreshSeconds) ||
  config.refreshSeconds < 2 ||
  config.refreshSeconds > 40
) {
  throw Error("refreshSeconds must be 2–40");
}
// The process owns the only replay store. Limit memory across cameras.
const shots = [];
let size = 0;
function trimCamera(now) {
  while (
    shots.length &&
    (shots[0].t < now - config.minutes * 60000 || size > 160 * 1024 * 1024)
  ) {
    size -= shots.shift().bytes.length;
  }
}
function camera({ camera: cameraId, t, jpeg }) {
  const now = Date.now();
  trimCamera(now);
  if (
    typeof cameraId !== "string" ||
    cameraId.length > 60 ||
    !Number.isSafeInteger(t)
  ) {
    throw Error("Invalid camera");
  }
  if (jpeg !== undefined) {
    if (
      typeof jpeg !== "string" ||
      jpeg.length > 3000000 ||
      !jpeg.startsWith("/9j/") ||
      Math.abs(t - now) > 10000
    ) {
      throw Error("Invalid image");
    }
    const last = shots.findLast((p) => p.cameraId === cameraId);
    if (last && t - last.t < 750) {
      return null;
    }
    const bytes = Buffer.from(jpeg, "base64");
    shots.push({ cameraId, t, bytes });
    size += bytes.length;
    trimCamera(now);
    return null;
  }
  const shot = shots.findLast((p) => p.cameraId === cameraId && p.t <= t);
  return shot && t - shot.t < 2500
    ? { t: shot.t, jpeg: shot.bytes.toString("base64") }
    : null;
}
module.exports = {
  requestStats,
  camera,
  fuse,
  Fusion,
  read,
  resize,
  Feed,
  normalize,
  validateMinutes,
};
