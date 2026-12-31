const http = require("node:http"),
  fs = require("node:fs"),
  path = require("node:path");
const url = "http://127.0.0.1:48381/";
const open = () => require("node:child_process").exec('start "" ' + url);
const traffic = require("./traffic.cjs");
const files = {
  "/night.svg": "night.svg",
  "/astronomy.js": "node_modules/astronomy-engine/astronomy.browser.min.js",
  "/catalog.json": "catalog.json",
  "/sky.mjs": "sky.mjs",
  "/layers.mjs": "layers.mjs",
  "/visibility.mjs": "visibility.mjs",
  "/map.mjs": "map.mjs",
  "/leaflet.js": "node_modules/leaflet/dist/leaflet.js",
  "/leaflet.css": "node_modules/leaflet/dist/leaflet.css",
  "/calibration.json": "calibration.json",
  "/ridge.json": "ridge.json",
  "/geometry.mjs": "geometry.mjs",
  "/": "index.html",
  "/app.js": "app.js",
  "/alpine.svg": "alpine.svg",
  "/sample.json": "sample.json",
  "/style.css": "style.css",
};
http
  .createServer(async (req, res) => {
    if (req.headers.host !== "127.0.0.1:48381") {
      res.writeHead(403).end();
      return;
    }
    if (req.url.startsWith("/_serverFn/")) {
      return require("./rpc.cjs")(req, res, traffic);
    }
    if (req.url === "/profiles") {
      if (
        req.method !== "POST" ||
        req.headers.origin !== url.slice(0, -1) ||
        req.headers["x-skywatch"] !== "1"
      ) {
        return res.writeHead(403).end();
      }
      try {
        let body = "";
        for await (const chunk of req) {
          body += chunk;
          if (body.length > 8192) {
            throw Error("Profile too large");
          }
        }
        const { name, cfg, marks, method, startup, camera, display } =
          JSON.parse(body);
        const file = path.join(__dirname, "calibration.json");
        const cal = JSON.parse(fs.readFileSync(file, "utf8"));
        const exists = cal.profiles.some((p) => p.name === name);
        if (startup && exists) {
          cal.defaultProfile = name;
        } else {
          if (
            exists ||
            typeof name !== "string" ||
            !name.trim() ||
            name.length > 60
          ) {
            throw Error("Choose a unique name up to 60 characters.");
          }
          const bounds = {
            lat: [-90, 90],
            lon: [-180, 180],
            height: [-500, 5000],
            fov: [20, 110],
            heading: [0, 360],
            roll: [-30, 30],
            pitch: [-30, 50],
            k1: [-0.5, 0.5],
            k2: [-0.5, 0.5],
          };
          if (
            !Object.entries(bounds).every(
              ([k, [lo, hi]]) =>
                Number.isFinite(cfg[k]) && cfg[k] >= lo && cfg[k] <= hi,
            )
          ) {
            throw Error("Invalid calibration");
          }
          if (
            !Array.isArray(marks) ||
            marks.length > 40 ||
            !marks.every(
              ([i, x, y]) =>
                ((Number.isInteger(i) && i >= 0 && i < cal.peaks.length) ||
                  (Array.isArray(i) &&
                    i.length === 4 &&
                    Number.isFinite(i[0]) &&
                    Number.isFinite(i[1]) &&
                    typeof i[2] === "string" &&
                    typeof i[3] === "string")) &&
                [x, y].every((v) => Number.isFinite(v) && v >= 0 && v <= 1),
            )
          ) {
            throw Error("Invalid marks");
          }
          if (
            typeof camera !== "string" ||
            !camera.trim() ||
            camera.length > 60
          ) {
            throw Error("Enter a camera name up to 60 characters.");
          }
          if (
            display &&
            (!Object.keys(display).every((k) =>
              Object.hasOwn(cal.displayDefaults, k),
            ) ||
              Object.entries(display).some(([k, v]) =>
                k === "disabled"
                  ? !Array.isArray(v) || !v.every(Number.isInteger)
                  : typeof v !== typeof cal.displayDefaults[k] ||
                    (k === "units" && !["nm", "mi", "km"].includes(v)),
              ))
          ) {
            throw Error("Invalid display settings");
          }
          cal.profiles.push({
            name,
            cfg,
            marks,
            camera,
            display,
            method: String(method).slice(0, 200),
          });
        }
        fs.writeFileSync(file + ".tmp", JSON.stringify(cal, null, 2));
        fs.renameSync(file + ".tmp", file);
        res.setHeader("Content-Type", "application/json");
        res.end(
          JSON.stringify({
            profiles: cal.profiles,
            defaultProfile: cal.defaultProfile,
          }),
        );
      } catch (e) {
        res.writeHead(400).end(e.message);
      }
      return;
    }

    if (
      req.url === "/traffic" ||
      req.url === "/exchange" ||
      req.url === "/spool" ||
      req.url.startsWith("/spool?")
    ) {
      res.setHeader("Cache-Control", "no-store");
      if (req.headers["sec-fetch-site"] === "cross-site") {
        return res.writeHead(403).end();
      }

      const params = new URL(req.url, url).searchParams;
      if (req.method === "POST") {
        if (
          req.headers.origin !== url.slice(0, -1) ||
          req.headers["x-skywatch"] !== "1"
        ) {
          return res.writeHead(403).end();
        }
        try {
          traffic.resize(Number(params.get("minutes")));
        } catch (e) {
          return res.writeHead(400).end(e.message);
        }
      }
      const id =
        req.url === "/exchange" ? "exchange" : params.get("feed") || "live";
      let payload;
      try {
        const history = await traffic.read(
          id,
          Number(params.get("since")) || 0,
          params.get("refresh"),
        );
        payload = req.url.startsWith("/spool")
          ? history
          : history.frames.at(-1);
        if (!payload) {
          return res.writeHead(503).end(history.status || "No reports yet");
        }
      } catch (e) {
        return res.writeHead(400).end(e.message);
      }
      res.setHeader("Content-Type", "application/json");
      const json = JSON.stringify(payload);
      if (
        json.length > 50000 &&
        req.headers["accept-encoding"]?.includes("gzip")
      ) {
        res.setHeader("Content-Encoding", "gzip");
        require("node:zlib").gzip(json, { level: 1 }, (err, buf) =>
          err ? res.destroy() : res.end(buf),
        );
      } else {
        res.end(json);
      }
      return;
    }
    res.setHeader("Cache-Control", "no-cache");
    const file = files[req.url];
    if (!file) {
      res.writeHead(404).end();
      return;
    }
    res.setHeader(
      "Content-Type",
      {
        html: "text/html; charset=utf-8",
        mjs: "text/javascript",
        js: "text/javascript",
        svg: "image/svg+xml",
        css: "text/css",
        json: "application/json",
      }[file.split(".").pop()],
    );
    fs.createReadStream(path.join(__dirname, file)).pipe(res);
  })
  .on("error", (e) => {
    if (e.code === "EADDRINUSE" && process.argv.includes("--open")) {
      open();
    } else {
      throw e;
    }
  })
  .listen(48381, "127.0.0.1", () => {
    console.log(url, " Keep this window open while using Skywatch.");
    if (process.argv.includes("--open")) {
      open();
    }
  });
