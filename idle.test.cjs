const test = require("node:test");
const assert = require("node:assert/strict");
test("No provider polling between visible reads, even after the normal cadence", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setInterval"], now: Date.now() });
  const fetcher = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ now: Date.now(), ac: [] }),
  );
  const { read } = require("./traffic.cjs");
  const open = () => read("set.live.fi", 0);
  const [first] = await Promise.all([open(), open()]);
  assert.equal(fetcher.mock.callCount(), 2);
  t.mock.timers.tick((first.refreshSeconds + 5) * 1000);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(fetcher.mock.callCount(), 2);
  const [resumed] = await Promise.all([open(), open()]);
  assert.equal(fetcher.mock.callCount(), 4);
  assert(resumed.latest > first.latest);
  assert.equal(resumed.oldest, first.oldest);
});
