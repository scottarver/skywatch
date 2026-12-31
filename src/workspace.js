const choices = {
  panel: ["traffic", "layers", "align"],
  analysis: ["map", "range", "split"],
  scope: ["frame", "nearby"],
};
export function layoutState(session) {
  const saved = session?.workspace ?? {
    panel: session?.tune ? "align" : session?.options ? "layers" : "traffic",
  };
  return Object.fromEntries(
    Object.entries(choices).map(([key, allowed]) => [
      key,
      allowed.includes(saved[key]) ? saved[key] : allowed[0],
    ]),
  );
}
export function bindWorkspace(session, changed) {
  const state = layoutState(session);
  const $ = (id) => document.getElementById(id);
  const buttons = [...document.querySelectorAll("[data-switch]")];
  function sync() {
    for (const b of buttons) {
      b.setAttribute(
        "aria-pressed",
        String(b.value === state[b.dataset.switch]),
      );
    }
    for (const key of choices.panel) {
      $(key).hidden = key !== state.panel;
    }
    $("tune").hidden = state.panel !== "align";
    $("mapPanel").hidden = state.analysis === "range";
    $("visibility").hidden = state.analysis === "map";
    $("panes").classList.toggle("splitView", state.analysis === "split");
  }
  function choose(group, value) {
    state[group] = value;
    sync();
    changed(group);
  }
  for (const b of buttons) {
    b.onclick = () => choose(b.dataset.switch, b.value);
  }
  $("range").onclick = () => {
    choose("analysis", "range");
    $("panes").parentElement.scrollIntoView({ block: "start" });
  };
  $("mediaMenu").addEventListener("click", (e) => {
    if (e.target.closest("button")) {
      $("mediaMenu").hidePopover();
    }
  });
  $("mediaMenu").addEventListener("beforetoggle", () => {
    const box = $("mediaBtn").getBoundingClientRect();
    Object.assign($("mediaMenu").style, {
      top: box.bottom + 8 + "px",
      left: Math.max(6, Math.min(innerWidth - 190, box.left)) + "px",
    });
  });
  function hideOverlays(hidden) {
    $("scene").classList.toggle("clean", hidden);
    const label = hidden ? "Show overlays" : "Hide overlays";
    $("clean").setAttribute("aria-pressed", String(hidden));
    $("clean").setAttribute("aria-label", label);
    $("clean").title = label;
  }
  sync();
  $("clean").onclick = () =>
    hideOverlays(!$("scene").classList.contains("clean"));
  return { state, choose, hideOverlays };
}
export function radarMarkup(aircraft, camera, range, depth, selected) {
  const rad = Math.PI / 180;
  function xy(angle, r) {
    return [92 + r * Math.sin(angle * rad), 92 - r * Math.cos(angle * rad)];
  }
  const start = xy(camera.heading - camera.fov / 2, 73),
    end = xy(camera.heading + camera.fov / 2, 73);
  const points = aircraft.map((a) => {
    const [x, y] = xy(a.bearing, (73 * a.dist) / range);
    const color = depth ? a.color : a.visible ? "#9ce8ce" : "#8398ac";
    return (
      '<circle cx="' +
      x +
      '" cy="' +
      y +
      '" r="' +
      (a.id === selected ? 5 : a.visible ? 3.3 : 1.85) +
      '" fill="' +
      color +
      '" stroke="' +
      (a.id === selected ? "white" : "#0b141e") +
      '" stroke-width=".7"/>'
    );
  });
  return (
    '<svg viewBox="0 0 184 184" role="img" aria-label="North-up traffic radar"><g fill="none" stroke="#334456">' +
    [24, 49, 73]
      .map((r) => '<circle cx="92" cy="92" r="' + r + '"/>')
      .join("") +
    '<path d="M19 92h146M92 19v146 M40 40l104 104 M40 144 144 40" stroke-dasharray="2 4"/></g><path fill="#72edc629" stroke="#6edfc1" d="M92 92L' +
    start +
    "A73 73 0 0 1 " +
    end +
    'Z"/><g text-anchor="middle" fill="#98afbe" font-size="10"><text x="92" y="13">N</text><text x="92" y="180">S</text><text x="175" y="96">E</text><text x="9" y="96">W</text></g>' +
    points.join("") +
    '<circle cx="92" cy="92" r="3" fill="white"/></svg>'
  );
}

export function placeLandmark(
  { x, y, width, height },
  bounds,
  occupied,
  above,
) {
  const left = Math.max(3, Math.min(bounds.width - width - 3, x - width / 2));
  for (const direction of above ? [-1, 1] : [1, -1]) {
    for (let i = 0; i < 8; i++) {
      const top =
        y +
        direction * (14 + i * (height + 4)) -
        (direction === -1 ? height : 0);
      if (top < 3 || top + height > bounds.height - 3) {
        break;
      }
      if (
        !occupied.some(
          (b) =>
            left < b.x + b.tw + 4 &&
            left + width + 4 > b.x &&
            top < b.y + b.th + 3 &&
            top + height + 3 > b.y,
        )
      ) {
        return { x: left, y: top, tw: width, th: height };
      }
    }
  }
  return null;
}
