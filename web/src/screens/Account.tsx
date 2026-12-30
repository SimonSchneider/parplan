import { useEffect, useState } from "preact/hooks";
import { api, errorMessage, loginUrl } from "../api.ts";
import { useApp, useStore } from "../ui/context.tsx";
import { Link } from "../ui/router.tsx";
import { Confirm, count, Icon, Screen } from "../ui/widgets.tsx";

export function Account() {
  const { user, status, signOut, toast } = useApp();
  const waiting = useStore().unsyncedCount;
  const [confirming, setConfirming] = useState(false);
  const [passkeys, setPasskeys] = useState(false);
  useEffect(() => void api.signInOptions().then((o) => setPasskeys(o.passkeys), () => {}), []);
  if (!user || status === "local") {
    return (
      <Screen title="Konto" back="/">
        <p class="lead">Dina planer finns bara på den här enheten. Med ett konto synkas de till dina andra enheter, och du kan dela dem med andra.</p>
        <a class="button primary wide" href={loginUrl("/")}>
          Logga in
        </a>
      </Screen>
    );
  }
  const leave = () => signOut().catch((err) => toast({ text: errorMessage(err) }));
  return (
    <Screen title="Konto" back="/">
      <ul class="rows">
        <li>
          <span>
            {user.name}
            {user.email && <small>{user.email}</small>}
          </span>
        </li>
        <li>
          <span>Synk</span>
          <span class="hint">
            {waiting > 0
              ? `${count(waiting, "ändring", "ändringar")} väntar`
              : { synced: "Allt är synkat", syncing: "Synkar…", offline: "Offline", signedOut: "Utloggad" }[status]}
          </span>
        </li>
        {passkeys && (
          <li>
            <Link href="/account/passkeys" class="row-link">
              <span>
                Nycklar
                <small>Logga in på andra enheter, eller ta bort en förlorad</small>
              </span>
              <Icon name="next" />
            </Link>
          </li>
        )}
      </ul>
      <button type="button" class="wide" onClick={() => (waiting > 0 ? setConfirming(true) : void leave())}>
        Logga ut
      </button>
      {confirming && (
        <Confirm
          title="Logga ut nu?"
          text={`${count(waiting, "ändring", "ändringar")} på den här enheten har inte nått servern än och går förlorade.`}
          action="Logga ut ändå"
          onClose={() => setConfirming(false)}
          onConfirm={() => {
            setConfirming(false);
            void leave();
          }}
        />
      )}
    </Screen>
  );
}
