import type { PluginSidebarItemProps, PluginPopoverProps } from "@getpaseo/plugin/client";
import { useRpc } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { Text, View } from "react-native";
import { chatGptSidebarUsage } from "../shared/chatgpt.js";

const CHATGPT_MARK = `<svg viewBox="0 0 24 24"><path fill="currentColor" d="M22.282 9.821a5.985 5.985 0 0 0-.516-4.91 6.046 6.046 0 0 0-6.51-2.9A6.065 6.065 0 0 0 4.981 4.18a5.985 5.985 0 0 0-3.998 2.9 6.046 6.046 0 0 0 .743 7.097 5.98 5.98 0 0 0 .51 4.911 6.051 6.051 0 0 0 6.515 2.9A5.985 5.985 0 0 0 13.26 24a6.056 6.056 0 0 0 5.772-4.206 5.99 5.99 0 0 0 3.997-2.9 6.056 6.056 0 0 0-.747-7.073zM13.26 22.43a4.476 4.476 0 0 1-2.876-1.04l.141-.081 4.779-2.758a.795.795 0 0 0 .392-.681v-6.737l2.02 1.168a.071.071 0 0 1 .038.052v5.583a4.504 4.504 0 0 1-4.494 4.494zM3.6 18.304a4.47 4.47 0 0 1-.535-3.014l.142.085 4.783 2.759a.771.771 0 0 0 .78 0l5.843-3.369v2.332a.08.08 0 0 1-.033.062L9.74 19.95a4.5 4.5 0 0 1-6.14-1.646zM2.34 7.896a4.485 4.485 0 0 1 2.366-1.973V11.6a.766.766 0 0 0 .388.676l5.815 3.355-2.02 1.168a.076.076 0 0 1-.071 0l-4.83-2.786A4.504 4.504 0 0 1 2.34 7.872zm16.597 3.855l-5.833-3.387L15.119 7.2a.076.076 0 0 1 .071 0l4.83 2.791a4.494 4.494 0 0 1-.676 8.105v-5.678a.79.79 0 0 0-.407-.667zm2.01-3.023l-.141-.085-4.774-2.782a.776.776 0 0 0-.785 0L9.409 9.23V6.897a.066.066 0 0 1 .028-.061l4.83-2.787a4.5 4.5 0 0 1 6.68 4.66zM8.3 12.862l-2.02-1.163a.08.08 0 0 1-.038-.057V6.075a4.5 4.5 0 0 1 7.375-3.453l-.142.08L8.694 5.458a.795.795 0 0 0-.393.681zm1.097-2.365l2.602-1.5 2.607 1.5v2.999l-2.597 1.5-2.607-1.5z"/></svg>`;

function useSnapshot() {
  const load = useRpc(chatGptSidebarUsage);
  return useQuery({
    queryKey: ["chatgpt-usage", "sidebar"],
    queryFn: () => load({}),
    refetchInterval: 5 * 60_000,
    refetchOnWindowFocus: false,
    retry: 1,
    staleTime: 60_000,
  });
}

function formatPct(value: number | null): string | null {
  return value === null ? null : `${Math.round(value)}%`;
}

function windowText(window: { shortLabel: string | null; usedPct: number | null }): string {
  const pct = formatPct(window.usedPct);
  if (!pct) return "—";
  return window.shortLabel ? `${pct} ${window.shortLabel}` : pct;
}

function resetText(resetsAt: string | null): string | null {
  if (!resetsAt) return null;
  const date = new Date(resetsAt);
  if (Number.isNaN(date.getTime())) return null;
  return `Resets ${date.toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })}`;
}

function ChatGptDetails({ theme }: PluginPopoverProps) {
  const { data } = useSnapshot();
  const muted = { color: theme.colors.foregroundMuted, fontSize: 12 } as const;

  return (
    <View style={{ gap: 8, minWidth: 240, maxWidth: 320, padding: 16 }}>
      <Text style={{ color: theme.colors.foreground, fontSize: 15, fontWeight: "600" }}>
        ChatGPT
      </Text>
      {data?.status === "available" ? (
        <>
          {data.planLabel ? (
            <Text style={{ color: theme.colors.foreground, fontSize: 20, fontWeight: "600" }}>
              {data.planLabel}
            </Text>
          ) : null}
          {data.windows.map((window) => (
            <View key={window.id} style={{ gap: 2 }}>
              <View
                style={{ flexDirection: "row", gap: 16, justifyContent: "space-between" }}
              >
                <Text style={muted}>{window.label}</Text>
                <Text style={{ color: theme.colors.foreground, fontSize: 12 }}>
                  {formatPct(window.usedPct) ?? "—"} used
                </Text>
              </View>
              {resetText(window.resetsAt) ? (
                <Text style={muted}>{resetText(window.resetsAt)}</Text>
              ) : null}
            </View>
          ))}
          {data.details.map((detail) => (
            <View
              key={`${detail.label}:${detail.value}`}
              style={{ flexDirection: "row", gap: 16, justifyContent: "space-between" }}
            >
              <Text style={muted}>{detail.label}</Text>
              <Text style={{ color: theme.colors.foreground, fontSize: 12 }}>{detail.value}</Text>
            </View>
          ))}
          <Text style={muted}>
            Updated{" "}
            {new Date(data.updatedAt).toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            })}
          </Text>
        </>
      ) : (
        <Text style={muted}>Usage is unavailable.</Text>
      )}
    </View>
  );
}

export function ChatGptSidebarItem({ theme, openPopover }: PluginSidebarItemProps) {
  const { data } = useSnapshot();
  if (!data || data.status !== "available" || data.windows.length === 0) return null;

  const trailing = (
    <View style={{ alignItems: "baseline", flexDirection: "row", gap: 6 }}>
      {data.windows.map((window) => (
        <Text
          key={window.id}
          style={{
            color:
              window.tone === "danger"
                ? theme.colors.statusDanger
                : window.tone === "warning"
                  ? theme.colors.statusWarning
                  : theme.colors.foreground,
            fontSize: 11,
            fontVariant: ["tabular-nums"],
          }}
        >
          {windowText(window)}
        </Text>
      ))}
    </View>
  );

  return (
    <SidebarRow
      icon={{ svg: CHATGPT_MARK }}
      label="ChatGPT"
      trailing={trailing}
      onPress={() => openPopover(ChatGptDetails)}
    />
  );
}
