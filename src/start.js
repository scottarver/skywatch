import { createStart, createCsrfMiddleware } from "@tanstack/react-start";
export const startInstance = createStart(() => ({
  requestMiddleware: [
    createCsrfMiddleware({ secFetchSite: ["same-site", "same-origin"] }),
  ],
}));
