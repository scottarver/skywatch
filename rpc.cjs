const origin = "http://127.0.0.1:48381";
module.exports = async function handle(req, res, traffic) {
  if (req.headers.origin !== origin || !req.url.startsWith("/_serverFn/")) {
    return res.writeHead(403).end();
  }
  res.setHeader("Access-Control-Allow-Origin", origin);
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "OPTIONS") {
    return res
      .writeHead(204, {
        "Access-Control-Allow-Methods": "POST",
        "Access-Control-Allow-Headers": "x-tsr-serverfn,content-type",
      })
      .end();
  }
  if (req.method !== "POST" || req.headers["x-tsr-serverfn"] !== "true") {
    return res.writeHead(403).end();
  }
  try {
    const handler = (await import("./dist/server/server.js")).default;
    const request = new Request("http://" + req.headers.host + req.url, {
      method: "POST",
      headers: req.headers,
      body: req,
      duplex: "half",
    });
    const response = await handler.fetch(request, { context: { traffic } });
    const bytes = Buffer.from(await response.arrayBuffer());
    res.statusCode = response.status;
    res.setHeader(
      "Content-Type",
      response.headers.get("content-type") || "application/json",
    );
    for (const [key, value] of response.headers) {
      if (key.startsWith("x-")) {
        res.setHeader(key, value);
      }
    }
    res.setHeader("Access-Control-Expose-Headers", "*");
    if (
      bytes.length > 40000 &&
      req.headers["accept-encoding"]?.includes("gzip")
    ) {
      res.setHeader("Content-Encoding", "gzip");
      require("node:zlib").gzip(bytes, { level: 1 }, (err, buf) =>
        err ? res.destroy() : res.end(buf),
      );
    } else {
      res.end(bytes);
    }
  } catch (e) {
    console.error(e);
    res.writeHead(500).end("Feed unavailable");
  }
};
