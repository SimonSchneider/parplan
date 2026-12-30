import type { ComponentChildren } from "preact";
import { useEffect, useState } from "preact/hooks";
import { api, errorMessage, providerUrl, type InvitePreview, type SignInOptions } from "../api.ts";
import { canUsePasskeys, createPasskey, passkeyError, signInWithPasskey } from "../passkeys.ts";
import { HttpError } from "../sync/syncer.ts";
import { match } from "../ui/router.tsx";
import { InvitedTo, joined, usedUp } from "./Invite.tsx";

/** For people who aren't signed in. */
export function SignIn(props: { returnTo: string; offline?: boolean }) {
  const { returnTo } = props;
  const [offline, setOffline] = useState(props.offline ?? false);
  const [options, setOptions] = useState<SignInOptions>();
  const [invite, setInvite] = useState<InvitePreview>();
  const [error, setError] = useState<string>();
  const token = match("/invite/:token", returnTo)?.["token"];

  useEffect(() => {
    if (offline) return;
    void (async () => {
      try {
        const got = await api.signInOptions();
        if (got.provider && !got.passkeys) return location.replace(providerUrl(returnTo));
        if (got.passkeys && token) {
          await api.previewInviteToNewcomer(token).then(setInvite, (err) => {
            if (!(err instanceof HttpError && err.status === 404)) throw err;
            setError(usedUp);
          });
        }
        setOptions(got);
      } catch {
        setOffline(true);
      }
    })();
  }, []);

  if (offline) {
    return (
      <Welcome text="Parplan når inte servern. Du behöver vara uppkopplad för att logga in.">
        <button type="button" class="primary" onClick={() => location.reload()}>
          Försök igen
        </button>
      </Welcome>
    );
  }
  if (!options) return null;
  const provider = (label: string, primary: boolean) => (
    <a class={primary ? "button primary" : "button"} href={providerUrl(returnTo)}>
      {label}
    </a>
  );
  if (!options.passkeys) return <Welcome>{provider("Logga in", true)}</Welcome>;
  if (!canUsePasskeys()) {
    return (
      <Welcome text={options.provider ? undefined : "Webbläsaren kan inte använda nycklar (passkeys). Öppna Parplan i en annan, eller uppdatera den här."}>
        {options.provider && provider("Logga in", true)}
      </Welcome>
    );
  }
  const signIn = (primary: boolean) => (
    <Action label={options.provider ? "Logga in med nyckel" : "Logga in"} primary={primary} run={signInWithPasskey} then={() => location.assign(returnTo)} />
  );
  if (options.setup) {
    return (
      <Welcome text="Skapa det första kontot. Sedan kan du bjuda in andra.">
        <NewAccount code action="Skapa konto" create={(name, code) => createPasskey({ setup: code, name })} then={() => location.assign(returnTo)} />
        {options.provider && provider("Logga in på annat sätt", false)}
      </Welcome>
    );
  }
  if (invite && token) {
    return (
      <Welcome text={<InvitedTo invite={invite} />}>
        <NewAccount action="Skapa konto och gå med" create={(name) => createPasskey({ invite: token, name })} then={(made) => location.assign(joined(made.scope ?? ""))} />
        <p class="hint">Har du redan ett konto?</p>
        {signIn(false)}
        {options.provider && provider("Logga in på annat sätt", false)}
      </Welcome>
    );
  }
  return (
    <Welcome>
      {error && <p class="error">{error}</p>}
      {signIn(true)}
      {options.provider ? provider("Logga in på annat sätt", false) : <p class="hint">Ny här? Be någon som använder den här servern om en inbjudan. Du kan också planera utan konto, på bara den här enheten.</p>}
    </Welcome>
  );
}

/** Opened from a link that adds a passkey to an account. */
export function AddByLink({ token }: { token: string }) {
  const [name, setName] = useState<string>();
  const [error, setError] = useState<string>();
  useEffect(
    () =>
      void api.previewPasskeyLink(token).then(
        (l) => setName(l.name),
        (err) => setError(err instanceof HttpError && err.status === 404 ? "Länken är redan använd, eller har gått ut. Skapa en ny." : errorMessage(err)),
      ),
    [token],
  );
  if (error) {
    return (
      <Welcome text={error}>
        <a class="button" href="/">
          Till Parplan
        </a>
      </Welcome>
    );
  }
  if (!name) return null;
  return (
    <Welcome text={`Logga in på kontot ${name} på den här enheten. Den får en egen nyckel, så nästa gång räcker ansikte, finger eller skärmlås.`}>
      {canUsePasskeys() ? <Action label="Lägg till nyckel" primary run={() => createPasskey({ link: token })} then={() => location.assign("/")} /> : <p class="error">Webbläsaren kan inte använda nycklar (passkeys). Öppna länken i en annan.</p>}
    </Welcome>
  );
}

function Welcome(props: { text?: ComponentChildren; children: ComponentChildren }) {
  const text = props.text ?? "Logga in för att synka planen mellan enheter och planera tillsammans.";
  return (
    <main class="welcome">
      <img src="/icon.svg" alt="" width="96" height="96" />
      <h1>Parplan</h1>
      {typeof text === "string" ? <p>{text}</p> : text}
      {props.children}
      <a class="hint" href="/">
        Fortsätt utan konto
      </a>
    </main>
  );
}

function NewAccount<T>(props: { code?: boolean; action: string; create: (name: string, code: string) => Promise<T>; then: (result: T) => void }) {
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  return (
    <form onSubmit={(e) => e.preventDefault()}>
      {props.code && (
        <label class="field">
          <span>Startkod, från serverns inställningar</span>
          <input type="password" value={code} autocomplete="off" onInput={(e) => setCode(e.currentTarget.value)} />
        </label>
      )}
      <label class="field">
        <span>Ditt namn, som andra ser det</span>
        <input value={name} maxLength={100} autocomplete="name" onInput={(e) => setName(e.currentTarget.value)} />
      </label>
      <Action label={props.action} primary submit disabled={!name.trim() || (props.code && !code)} run={() => props.create(name.trim(), code.trim())} then={props.then} />
      <p class="hint">Inget lösenord behövs. Du loggar in med ansikte, finger eller skärmlås.</p>
    </form>
  );
}

/** A button for something that takes a while and may fail. */
function Action<T>(props: { label: string; primary?: boolean; submit?: boolean; disabled?: boolean | undefined; run: () => Promise<T>; then: (result: T) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const run = async () => {
    setBusy(true);
    setError(undefined);
    try {
      props.then(await props.run());
    } catch (err) {
      setError(passkeyError(err));
      setBusy(false);
    }
  };
  return (
    <>
      <button type={props.submit ? "submit" : "button"} class={props.primary ? "primary" : ""} disabled={busy || props.disabled} onClick={() => void run()}>
        {props.label}
      </button>
      {error && (
        <p class="error" role="alert">
          {error}
        </p>
      )}
    </>
  );
}
