import { useApp } from "../ui/context.tsx";
import { Screen } from "../ui/widgets.tsx";

/** Shown for a plan that was deleted or unshared, or hasn't synced yet, and for addresses that lead nowhere. */
export function Missing(props: { plan?: boolean }) {
  const { status } = useApp();
  return (
    <Screen title="Finns inte här" back="/plans">
      <p class="empty">{!props.plan ? "Den här sidan finns inte." : status === "syncing" ? "Letar efter planen…" : "Planen är borttagen, eller inte delad med dig."}</p>
    </Screen>
  );
}
