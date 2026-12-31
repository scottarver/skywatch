import test from "node:test";
import assert from "node:assert/strict";
import calibration from "./calibration.json" with { type: "json" };
import ridge from "./ridge.json" with { type: "json" };
import { predict, reference, summitLine, fit } from "./geometry.mjs";
import { unproject } from "./layers.mjs";
import { terrain, minimum } from "./visibility.mjs";
import traffic from "./traffic.cjs";
const c = calibration.profiles[0].cfg;
test("Ground line crosses summit and ignores aircraft height", () => {
  const line = summitLine(c);
  const [, lat, lon] = calibration.peaks[0];
  assert(Math.abs(line.offset({ lat, lon })) < 0.001);
  assert(line.offset(c) < 0);
  assert(line.offset({ lat: lat - 0.1, lon: lon + 0.1, height: 15000 }) > 0);
  assert(line.length > 46000 && line.length < 47000);
});
test("Image to bearing round trip includes roll and lens distortion", () => {
  for (const x of [1, 100, 1920, 3700, 3839]) {
    for (const y of [1, 900, 2159]) {
      const { bearing, elevation } = unproject(c, x, y, 3840, 2160);
      const p = reference(c, [bearing, elevation], 3840, 2160);
      assert(Math.hypot(p.x - x, p.y - y) < 0.001);
    }
  }
});
test("Synthetic references recover camera orientation", () => {
  const points = [0, 1, 2, 3, 4, 5].map((i) => {
    const p = reference(c, i, 3840, 2160);
    return [i, p.x / 3840, p.y / 2160];
  });
  const solved = fit(
    { ...c, heading: c.heading + 1, pitch: c.pitch - 1 },
    points,
    3840,
    2160,
  );
  assert(Math.abs(solved.heading - c.heading) < 0.01);
});
test("100 statute miles: terrain raises the curvature floor near Summit", () => {
  terrain(c, ridge);
  const { earth, land } = minimum(c, 160934.4, c.heading);
  assert(earth > 3000 && earth < 4000);
  assert(land > 40000 && land < 60000);
  assert.equal(minimum(c, 1000, c.heading).land, 0);
});
test("Report age included once and stale reports expire", () => {
  const ac = {
    lat: 39,
    lon: -106,
    alt_baro: 10000,
    baro_rate: 600,
    track: 90,
    gs: 350,
    seen_pos: 2,
  };
  const p = predict(ac, 10000, 18000);
  assert.equal(p.ft, 10100);
  assert.deepEqual(p, predict({ ...ac, fixTime: 8000 }, 10000, 18000));
  assert.equal(predict(ac, 10000, 60000), null);
});
test("Shared requests, normalization and retention", async () => {
  let calls = 0;
  const now = Date.now(),
    ac = [
      { hex: "123456", lat: 39, lon: -106, alt_baro: 20000 },
      { hex: "abc", alt_baro: "ground" },
    ];
  const feed = new traffic.Feed(
    { name: "test", url: "https://example.invalid" },
    async () => {
      calls++;
      return Response.json({ now, ac });
    },
  );
  await Promise.all([feed.poll(), feed.poll()]);
  assert.equal(calls, 1);
  assert.equal(feed.frames[0].ac.length, 1);
  feed.frames.unshift({ now: now - 301000, ac: [] });
  feed.trim(5);
  assert.equal(feed.frames.length, 1);
  assert.throws(() => traffic.validateMinutes(31));
  assert.throws(() => traffic.normalize({}));
});
test("Key-only adapters refuse a missing key before dispatch", async () => {
  const feed = new traffic.Feed(
    { name: "ADS-B Exchange", missing: "ADSBX_API_KEY" },
    () => assert.fail("unexpected HTTP request"),
  );
  await feed.poll();
  assert.match(feed.status, /ADSBX_API_KEY/);
});
test("Rate limit backoff suppresses repeat upstream requests", async () => {
  let calls = 0;
  const feed = new traffic.Feed({ name: "test" }, async () => {
    calls++;
    return new Response(null, {
      status: 429,
      headers: { "retry-after": "300" },
    });
  });
  await feed.poll();
  await feed.poll();
  assert.equal(calls, 1);
  assert(feed.next > Date.now() + 290000);
});
test("Distant demo landmarks are beyond the summit and obstructed", async () => {
  const { landmarkState } = await import("./geometry.mjs");
  for (const index of [3]) {
    const p = landmarkState(c, index);
    assert.equal(p.side, "Beyond summit");
    assert.equal(p.hidden, true);
  }
  assert.equal(landmarkState(c, 1).side, "Camera side");
  assert.equal(landmarkState(c, 1).hidden, false);
  assert.equal(landmarkState({ ...c, lat: 48 }, 3).obstruction, null);
});
test("Horizon excludes 560 feet at 88 miles without a blanket altitude cutoff", async () => {
  const { passesVisibility } = await import("./visibility.mjs");
  terrain(c, ridge);
  const filters = calibration.displayDefaults;
  const low = {
    dist: (88 * 1609.344) / 1852,
    ft: 560,
    bearing: 90,
    beyond: true,
  };
  assert.equal(filters.blockEarth, true);
  assert.equal(filters.blockLand, true);
  assert(minimum(c, low.dist * 1852, low.bearing).earth > 2000);
  assert.equal(passesVisibility(c, low, filters), false);
  assert.equal(
    passesVisibility(c, { ...low, dist: 2, beyond: false }, filters),
    true,
  );
  assert.equal(
    passesVisibility(c, low, {
      ...filters,
      blockEarth: false,
      blockLand: false,
    }),
    true,
  );
});
test("Range, terrain bearing and mountain side use each aircraft position", async () => {
  const { passesVisibility } = await import("./visibility.mjs");
  terrain(c, ridge);
  const filters = calibration.displayDefaults;
  const flight = { dist: 80, ft: 30000, bearing: 90, beyond: true };
  assert.equal(passesVisibility(c, flight, filters), true);
  assert.equal(
    passesVisibility(c, { ...flight, bearing: 180 }, filters),
    false,
  );
  assert.equal(passesVisibility(c, flight, { ...filters, range: 79 }), false);
  assert.equal(
    passesVisibility(c, flight, { ...filters, side: "near" }),
    false,
  );
});
test("Fill covers all corners and keeps bearings registered after rotation", async () => {
  const { imageFrame } = await import("./geometry.mjs");
  for (const angle of [-23, 0, c.roll, 19]) {
    for (const [w, h] of [
      [960, 540],
      [1365, 768],
      [720, 900],
      [1800, 600],
    ]) {
      const frame = imageFrame(w, h, 16 / 9, angle, true);
      const view = { ...c, roll: angle, source: { ...c, roll: angle }, frame };
      for (const x of [0, w]) {
        for (const y of [0, h]) {
          const p = frame.toImage(x, y);
          assert(
            p.x >= -1e-8 &&
              p.x <= frame.width + 1e-8 &&
              p.y >= -1e-8 &&
              p.y <= frame.height + 1e-8,
          );
        }
      }
      const p = reference(view, [c.heading + 1, c.pitch], w, h);
      assert(
        Math.abs(p.y - reference(view, [c.heading - 1, c.pitch], w, h).y) <
          1e-8,
      );
      const r = unproject(view, p.x, p.y, w, h);
      assert(Math.abs(r.bearing - c.heading - 1) < 1e-7);
      assert(Math.abs(r.elevation - c.pitch) < 1e-7);
    }
  }
});
test("Fusion keeps the freshest fix, enriches identity and discards stale aircraft", () => {
  const now = Date.now();
  const base = { hex: "abc123", lat: 39, lon: -106, alt_baro: 6000, gs: 200 };
  const merged = traffic.fuse([
    {
      source: "a",
      now,
      ac: [
        { ...base, flight: "TEST", seen_pos: 12 },
        { ...base, hex: "old", seen_pos: 65 },
      ],
    },
    {
      source: "b",
      now: now - 1000,
      ac: [
        { ...base, hex: "ABC123", lat: 46, gs: 230, seen_pos: 1 },
        { ...base, hex: "123456" },
      ],
    },
  ]);
  assert.equal(merged.ac.length, 2);
  const [p] = merged.ac;
  assert.equal(p.source, "b");
  assert.equal(p.flight, "TEST");
  assert.equal(p.lat, 46);
  assert.equal(p.gs, 230);
  assert.equal(p.fixTime, now - 2000);
  assert.equal(p.seen_pos, 2);
});
test("Fusion tolerates an unavailable feed without duplicating upstream polls", async () => {
  let calls = 0;
  const good = new traffic.Feed({ name: "ok" }, async () => {
    calls++;
    return Response.json({ now: Date.now(), ac: [] });
  });
  const bad = new traffic.Feed(
    { name: "offline" },
    async () => new Response(null, { status: 503 }),
  );
  const combined = new traffic.Fusion([good, bad]);
  await Promise.all([combined.poll(), good.poll()]);
  assert.equal(calls, 1);
  assert.deepEqual(combined.frames[0].sources, ["ok"]);
  assert.match(combined.status, /offline/);
});
test("A late tab reconstructs the same history without local retention rules", async () => {
  const { frameAt, replayWindow } = await import("./geometry.mjs");
  const f = (now) => ({ now, ac: [{ hex: "ab12", lat: 39 }] });
  const all = { oldest: 20000, latest: 40000, frames: [f(20000), f(40000)] };
  const late = replayWindow([], all);
  const early = replayWindow([f(1000), late[0]], {
    ...all,
    frames: [all.frames[1]],
  });
  assert.deepEqual(early, late);
  assert.equal(frameAt(early, 25000, 15).now, 20000);
  assert.equal(frameAt(late, null, 15).now, 40000);
  assert.equal(frameAt(late, 99999, 15).gap, true);
  assert(!("lookup" in all.frames[0]));
});
test("One request per provider across tabs and independent manual refresh", async () => {
  const counts = [0, 0];
  const sources = counts.map(
    (_, i) =>
      new traffic.Feed({ name: String(i) }, async () => {
        counts[i]++;
        return Response.json({ now: Date.now(), ac: [] });
      }),
  );
  const a = new traffic.Fusion(sources),
    b = new traffic.Fusion(sources);
  await Promise.all([a.refreshInputs(), b.refreshInputs(), a.refreshInputs()]);
  assert.deepEqual(counts, [1, 1]);
  sources[0].manualAfter = 0;
  await Promise.all([a.refreshInputs(sources[0]), b.refreshInputs(sources[0])]);
  assert.deepEqual(counts, [2, 1]);
  for (const f of sources) {
    f.manualAfter = 0;
  }
  await Promise.all([a.refreshInputs("all"), b.refreshInputs("all")]);
  assert.deepEqual(counts, [3, 2]);
});
test("Webcam frames are isolated by camera and cannot cross replay gaps", () => {
  const t = Date.now(),
    jpeg = "/9j/2Q==";
  traffic.camera({ camera: "A", t, jpeg });
  assert.equal(traffic.camera({ camera: "A", t: t + 500 }).jpeg, jpeg);
  assert.equal(traffic.camera({ camera: "B", t }), null);
  assert.equal(traffic.camera({ camera: "A", t: t + 3000 }), null);
});
test("Earth cross section touches the horizon and separates beyond it", async () => {
  const { earthSection } = await import("./visibility.mjs");
  const radius = 6371000;
  const tangent = earthSection(
    180,
    radius * Math.acos(radius / (radius + 180)),
  );
  assert(Math.abs(tangent.sight - tangent.ground) < 1e-6);
  const far = earthSection(180, 88 * 1609.344);
  assert(far.sight - far.ground > 2250);
});
test("Only outbound attempts affect totals and rolling request rates", async () => {
  const feed = new traffic.Feed(
    { name: "Test" },
    async () =>
      new Response(null, { status: 429, headers: { "retry-after": "90" } }),
  );
  await Promise.all([feed.poll(), feed.poll(), feed.poll(true)]);
  await feed.poll(true);
  const time = feed.stats.times[0];
  const stats = traffic.requestStats(feed.stats, time + 59999);
  assert.equal(stats.rpm, 1);
  assert.equal(stats.total, 1);
  assert.equal(stats.errors, 1);
  assert.equal(stats.limited, 1);
  assert.equal(traffic.requestStats(feed.stats, time + 60000).rpm, 0);
  const missing = new traffic.Feed({ name: "Keyed", missing: "KEY" });
  await missing.poll();
  assert.equal(missing.stats.total, 0);
});
test("Workspace restores valid panels, migrates old choices and rejects unknown views", async () => {
  const { layoutState } = await import("./src/workspace.js");
  assert.deepEqual(layoutState(null), {
    panel: "traffic",
    analysis: "map",
    scope: "frame",
  });
  assert.equal(layoutState({ tune: true }).panel, "align");
  assert.deepEqual(
    layoutState({
      workspace: { panel: "layers", analysis: "split", scope: "other" },
    }),
    { panel: "layers", analysis: "split", scope: "frame" },
  );
});
test("Arrival alerts ignore repeats, short gaps, replay, snapshots and stale data", async () => {
  const { arrivals, shouldListen } = await import("./src/alerts.js");
  const first = arrivals(new Map(), ["one"], 100);
  assert.deepEqual(first.entered, ["one"]);
  const second = arrivals(first.seen, ["one", "two"], 101);
  assert.deepEqual(second.entered, ["two"]);
  assert.deepEqual(arrivals(second.seen, ["two"], 30000).entered, []);
  assert.deepEqual(arrivals(second.seen, ["two"], 30101).entered, ["two"]);
  const live = {
    mode: "set.default",
    cursor: null,
    report: 100000,
    now: 101000,
    cadence: 15,
  };
  assert(shouldListen(live));
  for (const change of [
    { mode: "sample" },
    { cursor: 100000 },
    { gap: true },
    { now: 160000 },
  ]) {
    assert(!shouldListen({ ...live, ...change }));
  }
});
test("Debug output shares viewer decisions and emits only aircraft report fields", async () => {
  const { assessAircraft, explain, replayReports } =
    await import("./diagnostics.js");
  terrain(c, ridge);
  const scene = {
    view: c,
    divider: summitLine(c),
    w: 1000,
    h: 560,
    settings: calibration.displayDefaults,
    time: 1000,
    reportTime: 1000,
    prediction: true,
    markers: new Set(["abc"]),
    labels: new Set(["abc"]),
  };
  const a = {
    hex: "abc",
    lat: 38.8,
    lon: -106,
    alt_baro: 6200,
    token: "secret",
  };
  const result = assessAircraft(a, scene);
  assert.equal(explain(a, result, scene).reason, "Displayed");
  assert.equal(
    explain(a, result, { ...scene, clean: true }).reason,
    "Overlays hidden",
  );
  assert.equal(
    assessAircraft(a, { ...scene, settings: { ...scene.settings, range: 2 } })
      .reason,
    "Outside range",
  );
  assert.equal(
    assessAircraft(a, { ...scene, time: 60000 }).reason,
    "Position older than 45 s",
  );
  assert(
    !JSON.stringify(replayReports([{ now: 10, ac: [a] }])).includes("secret"),
  );
});
