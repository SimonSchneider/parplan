import { render } from "preact";
import { api } from "./api.ts";
import { App, openSession } from "./app.tsx";
import { importFromLink } from "./plan/link.ts";
import { AddByLink, SignIn } from "./screens/SignIn.tsx";
import { safeReturn, saveUser, savedUser } from "./session.ts";
import { match, restoreScroll } from "./ui/router.tsx";
import { followUpdates } from "./updates.ts";

const root = document.getElementById("app")!;

async function start(): Promise<void> {
  // These come before anyone's data is opened, as they may be for someone else.
  if (location.pathname === "/signin") return render(<SignIn returnTo={safeReturn(new URLSearchParams(location.search).get("return"), location.origin)} />, root);
  const link = match("/passkey/:token", location.pathname);
  if (link) return render(<AddByLink token={link["token"]!} />, root);

  const user = savedUser();
  // Start right away, and find out meanwhile whether someone has just signed in or changed their name.
  api.me().then(
    (me) => {
      if (user && me.id !== user.id) return; // syncing finds that out too, and starts over
      saveUser(me);
      if (!user) location.reload();
    },
    () => {},
  );
  const session = await openSession(user);
  const imported = await importFromLink(session.store);
  render(<App session={session} />, root);
  if (imported) session.onToast({ text: "Planen från länken är sparad här. Länken själv ändras inte längre." });
  restoreScroll();
  followUpdates(async () => {
    try {
      await session.store.saved();
    } catch {
      return false;
    }
    return !session.toasting; // a message may offer to undo something
  });
  void navigator.storage?.persist?.(); // ask the browser not to clear our data when space runs low
}

if ("serviceWorker" in navigator) {
  void navigator.serviceWorker.register("/sw.js");
}

start().catch((err) => {
  console.error(err);
  root.textContent = "Parplan kunde inte öppna sina data på den här enheten. Kontrollera att webbläsaren inte är i privat läge och ladda om.";
});
