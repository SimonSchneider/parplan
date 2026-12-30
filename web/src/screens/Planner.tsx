import { useEffect } from "preact/hooks";
import { savePlan } from "../session.ts";
import { useApp } from "../ui/context.tsx";
import { Link } from "../ui/router.tsx";
import { Icon, Screen, type IconName } from "../ui/widgets.tsx";
import { Calendar } from "./Calendar.tsx";
import { DaysLeft } from "./DaysLeft.tsx";
import { Family } from "./Family.tsx";
import { Missing } from "./Missing.tsx";
import { Money } from "./Money.tsx";
import { Overview } from "./Overview.tsx";
import { usePlan, type PlanView } from "./usePlan.ts";

const tabs: { path: string; label: string; icon: IconName; show: (props: { plan: PlanView }) => preact.JSX.Element }[] = [
  { path: "", label: "Plan", icon: "plan", show: Overview },
  { path: "calendar", label: "Kalender", icon: "calendar", show: Calendar },
  { path: "days", label: "Dagar", icon: "days", show: DaysLeft },
  { path: "money", label: "Inkomst", icon: "money", show: Money },
  { path: "family", label: "Familj", icon: "family", show: Family },
];

export const isTab = (path: string): boolean => tabs.some((t) => t.path === path && path !== "");

export function Planner(props: { id: string; tab: string | undefined }) {
  const plan = usePlan(props.id);
  const { status } = useApp();
  useEffect(() => {
    if (plan) savePlan(props.id);
  }, [props.id, plan !== undefined]);
  if (!plan) return <Missing plan />;
  const tab = tabs.find((t) => t.path === props.tab) ?? tabs[0]!;
  const members = plan.store.scope(props.id)?.members ?? 1;
  return (
    <Screen
      title={plan.row.name || "Plan"}
      back="/plans"
      wide
      action={
        <Link href={`/plans/${props.id}/sharing`} class="button share">
          <Icon name="people" />
          <span>{status !== "local" && members > 1 ? `${members} med` : "Dela"}</span>
        </Link>
      }
    >
      <nav class="tabs" aria-label="Planens delar">
        {tabs.map((t) => (
          <Link key={t.path} href={`/plans/${props.id}${t.path && `/${t.path}`}`} aria-current={t === tab ? "page" : undefined}>
            <Icon name={t.icon} />
            {t.label}
          </Link>
        ))}
      </nav>
      {!plan.canEdit && <p class="hint readonly">Du kan se planen, men inte ändra den.</p>}
      <tab.show plan={plan} />
    </Screen>
  );
}
