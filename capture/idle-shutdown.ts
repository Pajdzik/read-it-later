import type { Server } from "node:http";

export const CAPTURE_IDLE_TIMEOUT_MS = 30_000;

export function stopWhenIdle(server: Server, onIdle: () => void): void {
  let activeRequests = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function startIdleTimer() {
    timer = setTimeout(() => {
      server.close(onIdle);
      server.closeAllConnections();
    }, CAPTURE_IDLE_TIMEOUT_MS);
  }

  server.once("listening", startIdleTimer);
  server.once("close", () => clearTimeout(timer));
  server.prependListener("request", (_request, response) => {
    if (activeRequests++ === 0) clearTimeout(timer);
    response.once("close", () => {
      if (--activeRequests === 0 && server.listening) startIdleTimer();
    });
  });
}
