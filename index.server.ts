import type { PluginServerContext } from "@getpaseo/plugin/server";
import { sailUsageInput } from "./shared/input.js";
import { createUsageHandlers, SAIL_USAGE_SOURCE_ID } from "./server/usage.js";

export default function contribute(server: PluginServerContext) {
  const handlers = createUsageHandlers();

  server.registerUsageSource({
    id: SAIL_USAGE_SOURCE_ID,
    label: "Sail Research",
    icon: "assets/icon.svg",
    input: sailUsageInput,
    discover: handlers.discover,
    fetch: handlers.fetch,
  });

  return () => {};
}
