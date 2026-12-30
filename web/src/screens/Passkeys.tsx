import { useEffect, useState } from "preact/hooks";
import { api, errorMessage, type Passkey } from "../api.ts";
import { canUsePasskeys, createPasskey, passkeyError } from "../passkeys.ts";
import { useApp } from "../ui/context.tsx";
import { Confirm, CopyLink, Screen } from "../ui/widgets.tsx";

/** The user's passkeys, and ways to add another. */
export function Passkeys() {
  const { toast } = useApp();
  const [passkeys, setPasskeys] = useState<Passkey[]>();
  const [error, setError] = useState<string>();
  const [link, setLink] = useState<string>();
  const [removing, setRemoving] = useState<Passkey>();
  const load = () => api.passkeys().then(setPasskeys, (err) => setError(errorMessage(err)));
  useEffect(() => void load(), []);

  const add = async () => {
    try {
      await createPasskey({});
      toast({ text: "Nyckeln är tillagd" });
      await load();
    } catch (err) {
      toast({ text: passkeyError(err) });
    }
  };
  const makeLink = async () => {
    try {
      const { token } = await api.createPasskeyLink();
      setLink(`${location.origin}/passkey/${token}`);
    } catch (err) {
      toast({ text: errorMessage(err) });
    }
  };
  const remove = async (passkey: Passkey) => {
    setRemoving(undefined);
    try {
      await api.removePasskey(passkey.id);
      await load();
    } catch (err) {
      toast({ text: errorMessage(err) });
    }
  };
  const date = (ms: number) => new Date(ms).toLocaleDateString("sv-SE");
  return (
    <Screen title="Nycklar" back="/account">
      <p class="hint lead">Med en nyckel (passkey) loggar du in med ansikte, finger eller skärmlås. Apple, Google och lösenordshanterare brukar kopiera den till dina andra enheter.</p>
      {error && <p class="hint">{error}</p>}
      {passkeys?.length === 0 && <p class="empty">Inga nycklar än</p>}
      <ul class="rows">
        {passkeys?.map((p) => (
          <li key={p.id}>
            <span>
              {p.name}
              <small>
                Tillagd {date(p.createdAt)}, senast använd {date(p.usedAt)}
              </small>
            </span>
            <button type="button" aria-label={`Ta bort ${p.name}`} onClick={() => setRemoving(p)}>
              Ta bort
            </button>
          </li>
        ))}
      </ul>
      {canUsePasskeys() && (
        <button type="button" class="primary wide" disabled={!passkeys} onClick={() => void add()}>
          Lägg till en nyckel på den här enheten
        </button>
      )}
      <button type="button" class="wide below" disabled={!passkeys} onClick={() => void makeLink()}>
        Logga in på en annan enhet
      </button>
      {link && <CopyLink label="Nyckellänk" text="Öppna länken på din andra enhet inom 10 minuter. Den fungerar en gång. Den som öppnar den kommer in på ditt konto, så dela den inte." url={link} />}
      {removing && (
        <Confirm
          title={`Ta bort ${removing.name}?`}
          text="Alla enheter som loggat in med nyckeln loggas ut, kanske även den här."
          action="Ta bort"
          onClose={() => setRemoving(undefined)}
          onConfirm={() => void remove(removing)}
        />
      )}
    </Screen>
  );
}
