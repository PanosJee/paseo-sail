import type { PluginClientContext } from "@getpaseo/plugin/client";
import { ChatGptSidebarItem } from "./client/chatgpt-sidebar.js";
import { SailSidebarItem } from "./client/sidebar.js";

export default function contribute(client: PluginClientContext) {
  client.addSidebarFooterItem({
    id: "sail-usage",
    title: "Sail usage",
    Component: SailSidebarItem,
  });
  client.addSidebarFooterItem({
    id: "chatgpt-usage",
    title: "ChatGPT usage",
    Component: ChatGptSidebarItem,
  });

  return () => {};
}
