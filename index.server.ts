import type { PluginServerContext } from "@getpaseo/plugin/server";
import { sailUsageInput } from "./shared/input.js";
import { chatGptSidebarUsage } from "./shared/chatgpt.js";
import { sailSidebarUsage } from "./shared/sidebar.js";
import { readChatGptSidebarUsage, readSidebarUsage } from "./server/sidebar.js";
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
  server.handle(sailSidebarUsage, readSidebarUsage);
  server.handle(chatGptSidebarUsage, readChatGptSidebarUsage);

  return () => {};
}
