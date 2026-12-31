import { createRoot } from "react-dom/client";
import { useEffect, useState, useSyncExternalStore } from "react";
import {
  QueryClient,
  QueryClientProvider,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { cameraFn, historyFn, refreshFn } from "./feeds";
window.cameraFrame = (data) => cameraFn({ data, fetch: transport });
const transport = globalThis.fetch.bind(globalThis);
function describe(row, active, pending, now, error) {
  if (!row.available) {
    return ["Key required", "idle"];
  }
  if (!active) {
    return ["Off", "idle"];
  }
  if (pending) {
    return ["Refreshing…", "idle"];
  }
  if (error || row.error) {
    return [row.error?.includes("429") ? "Rate limited" : "Offline", "error"];
  }
  if (!row.now) {
    return ["Waiting", "idle"];
  }
  const age = Math.max(0, Math.round((now - row.now) / 1000));
  return [
    (age > 45 ? "Stale " : "Live ") + age + "s",
    age > 45 ? "error" : "live",
  ];
}
function subscribeVisibility(notify) {
  document.addEventListener("visibilitychange", notify);
  return () => document.removeEventListener("visibilitychange", notify);
}
const isVisible = () => document.visibilityState === "visible";

const changes = new BroadcastChannel("skywatch.feed.updated");
const storage = "skywatch.providers.v1";
function Totals({ rows }) {
  const sum = (field) =>
    rows.reduce((n, row) => n + (row.stats?.[field] ?? 0), 0);
  const start = rows[0]?.stats?.started;
  if (!start) {
    return null;
  }
  return (
    <details id="rates">
      <summary>
        {sum("rpm")}/min · {sum("total").toLocaleString()} requests
      </summary>
      <table>
        <thead>
          <tr>
            <th>
              Since{" "}
              {new Date(start).toLocaleTimeString([], {
                hour: "2-digit",
                minute: "2-digit",
              })}
            </th>
            <th>Total</th>
            <th>Failed</th>
            <th title="Rate limited">429</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ id, name, stats }) => (
            <tr key={id}>
              <td>{name}</td>
              <td>{stats.total.toLocaleString()}</td>
              <td>{stats.errors}</td>
              <td>{stats.limited}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}
function Panel({ api }) {
  const client = useQueryClient();
  const [selected, setSelected] = useState(
    () => localStorage.getItem(storage) || "default",
  );
  const [snapshot, setSnapshot] = useState(api.mode === "sample");
  const [now, setNow] = useState(Date.now);
  const visible = useSyncExternalStore(subscribeVisibility, isVisible);
  const watching = visible && !snapshot;
  const feed = "set." + selected;
  const key = ["traffic", feed];
  const [rows, setRows] = useState([]);
  const [failure, setFailure] = useState("");
  const query = useQuery({
    queryKey: key,
    enabled: watching,
    queryFn: ({ signal }) =>
      historyFn({
        data: { visible: isVisible(), feed, since: api.since(feed) },
        fetch: transport,
        signal,
      }),
    refetchInterval: 3000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: false,
    retry: false,
    gcTime: 0,
    structuralSharing: false,
  });
  const action = useMutation({
    mutationFn: async (args) => {
      await client.cancelQueries({ queryKey: key });
      return refreshFn({
        data: { visible: isVisible(), feed, since: api.since(feed), ...args },
        fetch: transport,
      });
    },
    onSuccess: (result, _args, _c, ctx) => {
      ctx.client.setQueryData(key, result);
      changes.postMessage({ feed, providers: result.providers });
    },
    onError: (e) => {
      setFailure(e.message);
      api.fail(e.message);
    },
  });
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    const sync = (e) => {
      if (e.key === storage && e.newValue) {
        setSelected(e.newValue);
      }
    };
    window.addEventListener("storage", sync);
    return () => {
      clearInterval(timer);
      window.removeEventListener("storage", sync);
    };
  }, []);
  useEffect(() => {
    api.switchMode(snapshot ? "sample" : feed);
  }, [snapshot, feed]);
  useEffect(() => {
    if (!query.data || snapshot) {
      return;
    }
    const result = query.data;
    setFailure("");
    setRows(result.providers);
    api.accept(result);
  }, [query.data, query.dataUpdatedAt, snapshot]);
  useEffect(() => {
    if (query.error) {
      setFailure(query.error.message);
      api.fail(query.error.message);
    }
  }, [query.error]);
  useEffect(() => {
    const el = document.getElementById("minutes");
    el.onchange = () => action.mutate({ minutes: Number(el.value) });
    return () => {
      el.onchange = null;
    };
  }, [action.mutate, feed]);
  useEffect(() => {
    function changed(event) {
      setRows(event.data.providers);
      if (watching && isVisible()) {
        client.invalidateQueries({ queryKey: ["traffic", feed] });
      }
    }
    changes.addEventListener("message", changed);
    return () => changes.removeEventListener("message", changed);
  }, [client, feed, watching]);
  const chosen =
    selected === "default"
      ? rows.filter((row) => row.enabled).map((r) => r.id)
      : selected.split(".");
  const pending = action.isPending ? action.variables.target : null;
  const locked = action.isPending || !watching;
  const canRefresh =
    rows.some(
      (r) => chosen.includes(r.id) && r.available && r.manualAfter <= now,
    ) &&
    rows.length > 0 &&
    rows.every(
      (r) =>
        !chosen.includes(r.id) ||
        !r.available ||
        r.manualAfter <= now ||
        r.error?.includes("429"),
    );
  function toggle(id) {
    const next = rows
      .filter((r) => r.available)
      .map((r) => r.id)
      .filter((k) => (k === id ? !chosen.includes(k) : chosen.includes(k)))
      .join(".");
    if (!next) {
      return;
    }
    localStorage.setItem(storage, next);
    setSelected(next);
  }
  return (
    <>
      <div className="bar">
        <b>Fusion</b>
        <button
          id="refresh"
          disabled={locked || !canRefresh}
          onClick={() => action.mutate({ target: "all" })}
        >
          {pending === "all" ? "Refreshing…" : "↻ Refresh all"}
        </button>
      </div>
      <div id="providers">
        {rows.map((row) => {
          const { id, name } = row;
          const active = chosen.includes(id);
          const [label, state] = describe(
            row,
            active,
            pending === "all" || pending === id,
            now,
            failure,
          );
          return (
            <div key={id} className="provider">
              <label>
                <input
                  type="checkbox"
                  disabled={locked || !row?.available}
                  checked={active && row?.available !== false}
                  onChange={() => toggle(id)}
                />
                {name}
              </label>
              <span className="rpm" title="Requests in the last 60 seconds">
                {row.available && row.stats ? row.stats.rpm + "/min" : ""}
              </span>
              <output
                data-state={state}
                title={
                  row?.error ||
                  failure ||
                  (row?.now
                    ? row.count +
                      " aircraft · " +
                      new Date(row.now).toLocaleTimeString()
                    : "")
                }
              >
                {snapshot && row?.available ? "Paused" : label}
              </output>
              <button
                aria-label={"Refresh " + name}
                title={"Refresh " + name}
                disabled={
                  locked || !active || !row?.available || row.manualAfter > now
                }
                onClick={() => action.mutate({ target: id })}
              >
                ↻
              </button>
            </div>
          );
        })}
      </div>
      <Totals rows={rows} />
      <button
        id="snapshot"
        aria-pressed={snapshot}
        onClick={() => setSnapshot(!snapshot)}
      >
        {snapshot ? "Start live feeds" : "Demo flights"}
      </button>
    </>
  );
}
window.mountFusion = (api) =>
  createRoot(document.getElementById("feedRoot")).render(
    <QueryClientProvider client={new QueryClient()}>
      <Panel api={api} />
    </QueryClientProvider>,
  );
