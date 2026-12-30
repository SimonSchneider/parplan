import { loginUrl } from "../api.ts";
import { useApp, useStore } from "../ui/context.tsx";
import { Link, navigate } from "../ui/router.tsx";
import { count, Icon, Screen } from "../ui/widgets.tsx";

/** All plans that the user takes part in. Also where people start. */
export function Plans() {
  const store = useStore();
  const { status } = useApp();
  const plans = store.all("plan").sort((a, b) => a.name.localeCompare(b.name, "sv"));
  const create = () => navigate("/new");
  const account = (
    <Link href="/account" class="icon-button" aria-label="Konto">
      <Icon name="account" />
    </Link>
  );
  if (plans.length === 0) {
    return (
      <Screen title="Parplan" action={account}>
        <div class="empty start">
          <img src="/icon.svg" alt="" width="88" height="88" />
          <p>Planera föräldraledigheten tillsammans: dagar, semester och vad det gör med inkomsten.</p>
          {status === "syncing" ? (
            <p>Hämtar dina planer…</p>
          ) : (
            <button type="button" class="primary" onClick={create}>
              Skapa en plan
            </button>
          )}
          {status === "local" && (
            <>
              <a class="button" href={loginUrl("/")}>
                Logga in
              </a>
              <p class="hint">Du kan börja utan konto. Planen sparas då på den här enheten, och följer med när du loggar in.</p>
            </>
          )}
        </div>
      </Screen>
    );
  }
  return (
    <Screen title="Planer" action={account}>
      <ul class="cards">
        {plans.map((p) => {
          const members = store.scope(p.id)?.members ?? 1;
          return (
            <li key={p.id}>
              <Link href={`/plans/${p.id}`} class="card">
                <strong>{p.name}</strong>
                <span>{status === "local" ? "Bara på den här enheten" : members > 1 ? `Delas av ${count(members, "person", "personer")}` : "Bara du"}</span>
              </Link>
            </li>
          );
        })}
      </ul>
      <button type="button" class="wide below" onClick={create}>
        <Icon name="plus" /> Ny plan
      </button>
    </Screen>
  );
}
