import { createServerFn } from "@tanstack/react-start";
function validate(data) {
  if (
    !/^set(\.[a-z0-9_-]+){1,32}$/.test(data?.feed) ||
    data.visible !== true ||
    !Number.isSafeInteger(data.since) ||
    data.since < 0
  ) {
    throw Error("Invalid feed");
  }
  return data;
}
export const historyFn = createServerFn({ method: "POST" })
  .validator(validate)
  .handler(({ data, context }) =>
    context.traffic.read(data.feed, data.since, null),
  );
export const refreshFn = createServerFn({ method: "POST" })
  .validator(validate)
  .handler(({ data, context }) => {
    if (data.minutes != null) {
      context.traffic.resize(data.minutes);
    }
    return context.traffic.read(data.feed, data.since, data.target);
  });

export const cameraFn = createServerFn({ method: "POST" })
  .validator((data) => data)
  .handler(({ data, context }) => context.traffic.camera(data));
