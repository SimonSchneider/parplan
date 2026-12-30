import { useEffect, useState } from "preact/hooks";
import { api, errorMessage, loginUrl, type InvitePreview } from "../api.ts";
import { HttpError } from "../sync/syncer.ts";
import { navigate } from "../ui/router.tsx";
import { Screen } from "../ui/widgets.tsx";

export const usedUp = "Inbjudan är redan använd, eller har gått ut. Be om en ny.";

export function InvitedTo({ invite }: { invite: InvitePreview }) {
  return (
    <p>
      {invite.invitedBy} har bjudit in dig till planen <strong>{invite.name}</strong>.
    </p>
  );
}

/** Where to go after joining a plan. */
export const joined = (plan: string): string => `/plans/${plan}`;

export function Invite(props: { token: string; onAccepted: () => void }) {
  const [invite, setInvite] = useState<InvitePreview>();
  const [error, setError] = useState<string>();
  const failed = (err: unknown) => {
    if (err instanceof HttpError && err.status === 401) location.href = loginUrl();
    else if (err instanceof HttpError && err.status === 404) setError(usedUp);
    else setError(errorMessage(err));
  };
  useEffect(() => void api.previewInvite(props.token).then(setInvite, failed), [props.token]);
  return (
    <Screen title="Inbjudan" back="/">
      {error && <p class="empty">{error}</p>}
      {invite && !error && (
        <div class="empty">
          <InvitedTo invite={invite} />
          <button
            type="button"
            class="primary wide"
            onClick={() =>
              void api.acceptInvite(props.token).then(() => {
                props.onAccepted();
                navigate(joined(invite.scope), { replace: true });
              }, failed)
            }
          >
            Gå med i {invite.name}
          </button>
        </div>
      )}
    </Screen>
  );
}
