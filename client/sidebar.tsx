import type { PluginSidebarItemProps, PluginPopoverProps } from "@getpaseo/plugin/client";
import { useRpc } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { Text, View } from "react-native";
import { sailSidebarUsage } from "../shared/sidebar.js";

const SAIL_MARK = `<svg viewBox="0 0 64 64"><path d="M32 12v27" stroke="currentColor" stroke-width="3.5" stroke-linecap="round"/><path d="M18 25l14 5 14-5" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M16 42h32c-3.4 6.6-9.1 10-16 10s-12.6-3.4-16-10z" fill="currentColor"/></svg>`;

function useSnapshot() {
  const load = useRpc(sailSidebarUsage);
  return useQuery({
    queryKey: ["sail-usage", "sidebar"],
    queryFn: () => load({}),
    refetchInterval: 5 * 60_000,
    refetchOnWindowFocus: false,
    retry: 1,
    staleTime: 60_000,
  });
}

function SailDetails({ theme }: PluginPopoverProps) {
  const { data } = useSnapshot();
  const muted = { color: theme.colors.foregroundMuted, fontSize: 12 } as const;

  return (
    <View style={{ gap: 8, minWidth: 240, maxWidth: 320, padding: 16 }}>
      <Text style={{ color: theme.colors.foreground, fontSize: 15, fontWeight: "600" }}>
        Sail Research
      </Text>
      {data?.status === "available" ? (
        <>
          {data.balance ? (
            <Text style={{ color: theme.colors.foreground, fontSize: 20, fontWeight: "600" }}>
              {data.balance}
            </Text>
          ) : null}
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
            Updated {new Date(data.updatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
          </Text>
        </>
      ) : (
        <Text style={muted}>Usage is unavailable.</Text>
      )}
    </View>
  );
}

export function SailSidebarItem({ theme, openPopover }: PluginSidebarItemProps) {
  const { data } = useSnapshot();
  if (!data || data.status !== "available") return null;

  const trailing = (
    <View style={{ alignItems: "baseline", flexDirection: "row", gap: 6 }}>
      {data.balance ? (
        <Text style={{ color: theme.colors.foreground, fontSize: 12, fontVariant: ["tabular-nums"] }}>
          {data.balance}
        </Text>
      ) : null}
      {data.spend ? (
        <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontVariant: ["tabular-nums"] }}>
          {data.spend}
        </Text>
      ) : null}
    </View>
  );

  return (
    <SidebarRow
      icon={{ svg: SAIL_MARK }}
      label="Sail"
      trailing={trailing}
      onPress={() => openPopover(SailDetails)}
    />
  );
}
