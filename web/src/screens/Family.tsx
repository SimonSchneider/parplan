import { useEffect, useState } from "preact/hooks";
import { PARENTS, usualIncome, type Pi } from "../plan/calc.ts";
import { parseDate } from "../plan/dates.ts";
import { addChild, childrenOf, parentOf, removeChild, saveParent, topupsOf } from "../plan/model.ts";
import { daysFor, reservedFor } from "../plan/rules.ts";
import { taxData } from "../plan/tax.ts";
import { maxLength, type Types } from "../schema.gen.ts";
import type { Row } from "../sync/store.ts";
import { useApp } from "../ui/context.tsx";
import { Link } from "../ui/router.tsx";
import { Confirm, formatNumber, Icon, NumberField, TextField } from "../ui/widgets.tsx";
import { Births } from "./NewPlan.tsx";
import type { PlanView } from "./usePlan.ts";

/** What the plan needs to know about everyone in it. */
export function Family({ plan }: { plan: PlanView }) {
  const { store, row, canEdit } = plan;
  return (
    <div class="columns">
      <div>
        <div class="with-action">
          <h2>Barn</h2>
          {canEdit && (
            <button type="button" class="small" onClick={() => addChild(store, row.id)}>
              <Icon name="plus" /> Lägg till barn
            </button>
          )}
        </div>
        {childrenOf(store, row.id).map((c) => (
          <ChildCard key={c.id} child={c} plan={plan} />
        ))}
      </div>
      <div>
        <h2>Föräldrar</h2>
        {PARENTS.map((pi) => (
          <ParentCard key={pi} pi={pi} plan={plan} />
        ))}
        <p class="hint">
          Den som har tillgång till planen kan se lönerna. <Link href={`/plans/${row.id}/sharing`}>Se vem som är med</Link>
        </p>
      </div>
    </div>
  );
}

function ChildCard({ child, plan }: { child: Row<"child">; plan: PlanView }) {
  const { store, data, canEdit } = plan;
  const [removing, setRemoving] = useState(false);
  const disabled = !canEdit;
  const save = (fields: Partial<Types["child"]>) => store.update(child, fields);
  const saveDate = (name: "birthDate" | "preschoolDate") => (text: string) => (text === "" || parseDate(text)) && save({ [name]: text });
  const births = child.births ?? 1;
  const total = daysFor(births);
  const most = total.sjuk - reservedFor(parseDate(child.birthDate)?.getFullYear() ?? 9999);
  const usedFields = [
    ["usedSjuk0", "usedLagsta0"],
    ["usedSjuk1", "usedLagsta1"],
  ] as const;
  const anyUsed = usedFields.flat().some((f) => child[f]);
  return (
    <section class="panel" aria-label={child.name}>
      <TextField label="Namn" value={child.name} maxLength={maxLength.child.name} disabled={disabled} onSave={(name) => name && save({ name })} />
      <div class="pair">
        <TextField label="Född, eller beräknat" type="date" value={child.birthDate} disabled={disabled} onSave={saveDate("birthDate")} />
        <TextField label="Börjar förskolan" type="date" value={child.preschoolDate} disabled={disabled} onSave={saveDate("preschoolDate")} />
      </div>
      <p class="hint">Från förskolestarten räknar vi med att föräldern jobbar de dagar i en period som är utan föräldrapenning.</p>
      <Births value={births} disabled={disabled} onChange={(n) => save({ births: n })} />
      {!anyUsed || data.from ? (
        <p class="hint">
          Dagar ni redan har tagit ut anger ni som <Link href={`/plans/${plan.row.id}/days`}>nuläge under Dagar</Link>.
        </p>
      ) : (
        <details open>
          <summary>Dagar ni redan har tagit ut</summary>
          <p class="hint">Bara dagar som inte finns i planen. Ni ser dem på Mina sidor hos Försäkringskassan.</p>
          {PARENTS.map((pi) => (
            <div class="pair" key={pi}>
              <NumberField label={`${data.parents[pi].name}, sjukpenningnivå`} value={child[usedFields[pi][0]]} min={0} max={most} disabled={disabled} onSave={(n) => save({ [usedFields[pi][0]]: n })} />
              <NumberField label="Lägstanivå" value={child[usedFields[pi][1]]} min={0} max={total.lagsta} disabled={disabled} onSave={(n) => save({ [usedFields[pi][1]]: n })} />
            </div>
          ))}
        </details>
      )}
      {canEdit && (
        <button type="button" class="danger small" onClick={() => setRemoving(true)}>
          Ta bort {child.name}
        </button>
      )}
      {removing && (
        <Confirm title={`Ta bort ${child.name}?`} text="Perioder, föräldralön och mål för barnet tas också bort. Det går inte att ångra." action="Ta bort" onClose={() => setRemoving(false)} onConfirm={() => removeChild(store, child)} />
      )}
    </section>
  );
}

function ParentCard({ pi, plan }: { pi: Pi; plan: PlanView }) {
  const { store, row, data, canEdit } = plan;
  const { toast } = useApp();
  const parent = parentOf(store, row.id, pi);
  const disabled = !canEdit;
  const save = (fields: Parameters<typeof saveParent>[3]) => saveParent(store, row.id, pi, fields);
  const topups = topupsOf(store, row.id, pi);
  return (
    <section class={`panel parent p${pi}`} aria-label={parent.name}>
      <div class="pair">
        <TextField label="Namn" value={parent.name} maxLength={maxLength.parent.name} disabled={disabled} onSave={(name) => save({ name })} />
        <NumberField label="Månadslön före skatt" value={parent.salary} min={0} max={1_000_000} unit="kr" disabled={disabled} onSave={(salary) => save({ salary })} />
      </div>
      <Tax pi={pi} plan={plan} save={save} />
      <div class="with-action">
        <h3>Föräldralön från arbetsgivaren</h3>
        {canEdit && data.children.length > 0 && (
          <button type="button" class="small" onClick={() => store.create("topup", row.id, { parent: pi, child: data.children[0]!.id, pct: 10, months: 6, createdAt: Date.now() })}>
            <Icon name="plus" /> Lägg till
          </button>
        )}
      </div>
      {topups.length === 0 && <p class="hint">Många arbetsgivare betalar ett tillägg under ledigheten. Titta i kollektivavtalet.</p>}
      {topups.map((t) => (
        <div class="topup" key={t.id}>
          {(data.children.length > 1 || !data.children.some((c) => c.id === t.child)) && (
            <label class="field">
              <span>Barn</span>
              <select value={t.child ?? ""} disabled={disabled} onChange={(e) => store.update(t, { child: e.currentTarget.value || null })}>
                <option value="">Välj</option>
                {data.children.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <NumberField label="Av lönen" unit="%" value={t.pct} min={0} max={100} disabled={disabled} onSave={(pct) => store.update(t, { pct })} />
          <NumberField label="I högst" unit="mån" value={t.months} min={0} max={36} disabled={disabled} onSave={(months) => store.update(t, { months })} />
          {canEdit && (
            <button
              type="button"
              class="icon-button quiet"
              aria-label="Ta bort föräldralönen"
              onClick={() => {
                store.remove(t);
                toast({ text: "Föräldralönen är borttagen", action: { label: "Ångra", run: () => store.restore(t) } });
              }}
            >
              <Icon name="trash" />
            </button>
          )}
        </div>
      ))}
    </section>
  );
}

/** Where a parent pays tax, for the income after tax. */
function Tax({ pi, plan, save }: { pi: Pi; plan: PlanView; save: (fields: { kommun?: string; forsamling?: string; churchTax?: boolean }) => void }) {
  const parent = parentOf(plan.store, plan.row.id, pi);
  const [open, setOpen] = useState(parent.kommun !== "");
  const disabled = !plan.canEdit;
  useEffect(() => {
    if (open) void taxData.load([parent]);
  }, [open]);
  const rates = taxData.rates;
  const names = (list: string[], chosen: string) => [...new Set([...list, ...(chosen ? [chosen] : [])])].sort((a, b) => a.localeCompare(b, "sv"));
  const { number, table } = taxData.tableFor(parent);
  const parishes = names((rates?.[parent.kommun] ?? []).map((f) => f.forsamling), parent.forsamling);
  return (
    <details open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Skatt{number !== undefined && `, tabell ${number}`}</summary>
      {!rates && !taxData.failed && <p class="hint">Hämtar skattesatser från Skatteverket…</p>}
      {taxData.failed && (
        <p class="error">
          Skattesatserna gick inte att hämta.{" "}
          <button type="button" class="small" onClick={() => void taxData.load([parent])}>
            Försök igen
          </button>
        </p>
      )}
      {(rates || parent.kommun) && (
        <div class="pair">
          <label class="field">
            <span>Kommun</span>
            <select
              value={parent.kommun}
              disabled={disabled}
              onChange={(e) => {
                const kommun = e.currentTarget.value;
                // The rate without the church's fee is the same in all parishes, so the first one will do.
                save({ kommun, forsamling: names((rates?.[kommun] ?? []).map((f) => f.forsamling), "")[0] ?? "" });
              }}
            >
              <option value="">Välj kommun</option>
              {names(Object.keys(rates ?? {}), parent.kommun).map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
          {parent.kommun && parent.churchTax && (
            <label class="field">
              <span>Församling</span>
              <select value={parent.forsamling} disabled={disabled} onChange={(e) => save({ forsamling: e.currentTarget.value })}>
                {parishes.map((f) => (
                  <option key={f}>{f}</option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}
      {parent.kommun && (
        <label class="switch">
          Medlem i Svenska kyrkan
          <input type="checkbox" checked={parent.churchTax} disabled={disabled} onChange={(e) => save({ churchTax: e.currentTarget.checked })} />
        </label>
      )}
      {table && <p class="hint">Lönen efter skatt är ungefär {formatNumber(usualIncome(plan.data.parents[pi]).net ?? 0)} kr i månaden.</p>}
    </details>
  );
}
