import { createCaptureServer } from "./server";
import { stopWhenIdle } from "./idle-shutdown";

const appOrigin = process.env.APP_ORIGIN;
if (!appOrigin || !["http:", "https:"].includes(new URL(appOrigin).protocol)) throw new Error("missing_app_origin");
const server = createCaptureServer(appOrigin);
// Run inside the VM so abandoned requests cannot strand the SDK's idle timer.
stopWhenIdle(server, () => process.exit(0));
server.listen(8080, "0.0.0.0");
