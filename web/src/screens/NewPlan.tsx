import { useState } from "preact/hooks";
import { parseDate } from "../plan/dates.ts";
import { createPlan } from "../plan/model.ts";
import { useApp } from "../ui/context.tsx";
import { navigate } from "../ui/router.tsx";
import { parseNumber, Screen, Segments } from "../ui/widgets.tsx";

/** Asks for what every plan needs. All of it can be changed later. */
export function NewPlan() {
  const { store, user } = useApp();
  const [child, setChild] = useState({ name: "", birthDate: "", births: 1 });
  const [parents, setParents] = useState([
    { name: user?.name ?? "", salary: "" },
    { name: "", salary: "" },
  ]);
  const change = (i: number, fields: Partial<(typeof parents)[number]>) => setParents(parents.map((p, n) => (n === i ? { ...p, ...fields } : p)));
  const create = () => {
    const name = child.name.trim() || (child.births > 1 ? "Barnen" : "Barnet");
    const salary = (text: string) => {
      const n = parseNumber(text);
      return n === undefined ? null : Math.max(0, n);
    };
    const plan = createPlan(store, {
      name: child.name.trim() ? `Ledighet med ${name}`.slice(0, 100) : "Föräldraledighet",
      child: { name, births: child.births, birthDate: parseDate(child.birthDate) ? child.birthDate : "" },
      parents: parents.map((p) => ({ name: p.name.trim(), salary: salary(p.salary) })),
    });
    navigate(`/plans/${plan}`, { replace: true });
  };
  return (
    <Screen title="Ny plan" back="/plans">
      <form
        class="setup"
        onSubmit={(e) => {
          e.preventDefault();
          create();
        }}
      >
        <fieldset>
          <legend>Barnet</legend>
          <label class="field">
            <span>Namn</span>
            <input value={child.name} maxLength={100} placeholder="Barnet" autocomplete="off" onInput={(e) => setChild({ ...child, name: e.currentTarget.value })} />
          </label>
          <label class="field">
            <span>Född, eller beräknad födsel</span>
            <input type="date" required value={child.birthDate} onInput={(e) => setChild({ ...child, birthDate: e.currentTarget.value })} />
          </label>
          <Births value={child.births} onChange={(births) => setChild({ ...child, births })} />
        </fieldset>
        {parents.map((p, i) => (
          <fieldset key={i} class={`p${i}`}>
            <legend>{i === 0 ? "Ena föräldern" : "Andra föräldern"}</legend>
            <div class="pair">
              <label class="field">
                <span>Namn</span>
                <input value={p.name} maxLength={100} placeholder={`Förälder ${i + 1}`} autocomplete="off" onInput={(e) => change(i, { name: e.currentTarget.value })} />
              </label>
              <label class="field">
                <span>Månadslön före skatt</span>
                <input inputMode="numeric" value={p.salary} placeholder="kr" autocomplete="off" onInput={(e) => change(i, { salary: e.currentTarget.value })} />
              </label>
            </div>
          </fieldset>
        ))}
        <button type="submit" class="primary wide">
          Skapa planen
        </button>
        <p class="hint">Allt går att ändra sedan. Lönen används bara för att räkna ut ersättningen.</p>
      </form>
    </Screen>
  );
}

export function Births(props: { value: number; onChange: (births: number) => void; disabled?: boolean }) {
  return (
    <div class="field">
      <span>Födda samtidigt</span>
      <Segments
        label="Födda samtidigt"
        value={props.value}
        disabled={props.disabled ?? false}
        onChange={props.onChange}
        options={[
          { value: 1, label: "Ett barn" },
          { value: 2, label: "Tvillingar" },
          { value: 3, label: "Trillingar" },
        ]}
      />
    </div>
  );
}
