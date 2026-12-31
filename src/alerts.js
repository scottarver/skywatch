const preference = "skywatch.audio.v1";
const recent = "skywatch.arrivals.v1";
const grace = 30000;

// Remember recently visible aircraft across brief gaps in position reports.
export function arrivals(previous, visible, now) {
  const seen = new Map([...previous].filter(([, t]) => now - t < grace));
  const entered = [];
  for (const id of visible) {
    if (!seen.has(id)) {
      entered.push(id);
    }
    seen.set(id, now);
  }
  return { entered, seen };
}
export function shouldListen({ mode, cursor, report, now, cadence, gap }) {
  return (
    mode !== "sample" &&
    cursor === null &&
    !gap &&
    report > 0 &&
    Math.abs(now - report) <= (cadence + 10) * 1000
  );
}
export function bindAlerts() {
  const button = document.getElementById("alerts"),
    volume = document.getElementById("volume"),
    test = document.getElementById("testAlert");
  let enabled = false,
    ctx,
    seen = new Map(),
    last = 0,
    primed = false;
  function state() {
    return {
      enabled,
      volume: +volume.value,
      ready: ctx?.state === "running",
      last,
    };
  }
  function sync() {
    const pending = enabled && !state().ready;
    button.setAttribute("aria-pressed", String(enabled));
    button.classList.toggle("pending", pending);
    button.title = pending
      ? "Click to resume audio"
      : enabled
        ? "Mute aircraft alerts"
        : "Sound when an aircraft enters the frame";
    button.setAttribute("aria-label", button.title);
    button.querySelector("span").textContent = pending
      ? "Resume audio"
      : enabled
        ? "Alerts on"
        : "Alerts";
  }
  function restore() {
    const pref = JSON.parse(localStorage.getItem(preference) || "null");
    enabled = pref?.enabled ?? false;
    volume.value = pref?.volume ?? 35;
    sync();
  }
  function save() {
    localStorage.setItem(
      preference,
      JSON.stringify({ enabled, volume: +volume.value }),
    );
    sync();
  }
  async function unlock() {
    if (!ctx) {
      ctx = new AudioContext();
      ctx.onstatechange = sync;
    }
    if (ctx.state === "suspended") {
      await ctx.resume();
    }
    sync();
  }
  function chime() {
    const osc = ctx.createOscillator(),
      gain = ctx.createGain(),
      start = ctx.currentTime;
    osc.frequency.setValueAtTime(910, start);
    osc.frequency.exponentialRampToValueAtTime(670, start + 0.16);
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(
      0.0018 * Number(volume.value),
      start + 0.014,
    );
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.42);
    osc.connect(gain).connect(ctx.destination);
    osc.start(start);
    osc.stop(start + 0.45);
  }
  button.onclick = async () => {
    const activate = !enabled || !state().ready;
    if (activate) {
      await unlock();
      chime();
    }
    enabled = activate;
    save();
  };
  volume.onchange = save;
  test.onclick = async () => {
    await unlock();
    chime();
  };
  window.addEventListener("storage", (e) => {
    if (e.key === preference) {
      restore();
    }
  });
  document.addEventListener("click", (e) => {
    if (enabled && !state().ready && !button.contains(e.target)) {
      void unlock();
    }
  });
  restore();
  function update(ids, live, camera) {
    if (!live) {
      primed = false;
      return;
    }
    const now = Date.now(),
      next = arrivals(seen, ids, now);
    seen = next.seen;
    const notify = primed && next.entered.length && enabled && state().ready;
    primed = true;
    if (!notify) {
      return;
    }
    function claim() {
      if (!enabled || !state().ready) {
        return;
      }
      const history = JSON.parse(localStorage.getItem(recent) || "[]").filter(
        (item) => now - item.time < grace,
      );
      const fresh = next.entered.filter(
        (id) =>
          !history.some((item) => item.camera === camera && item.id === id),
      );
      if (!fresh.length) {
        return;
      }
      localStorage.setItem(
        recent,
        JSON.stringify([
          ...history,
          ...fresh.map((id) => ({ id, camera, time: now })),
        ]),
      );
      last = now;
      chime();
    }
    if (navigator.locks) {
      void navigator.locks.request(recent, claim);
    } else {
      claim();
    }
  }
  return { update, state };
}
