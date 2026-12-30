import type { Entity, Op } from "./protocol.ts";

/**
 * Applies an edit to an entity, field by field: the last write to a field
 * wins, whichever arrives first. internal/store/merge.go is the other
 * implementation. testdata/merge.json holds cases that both must agree on.
 */
export function merge(into: Pick<Entity, "fields" | "stamps">, op: Pick<Op, "fields" | "stamp">): void {
  for (const [name, value] of Object.entries(op.fields)) {
    if (op.stamp <= (into.stamps[name] ?? "")) continue;
    into.fields[name] = value;
    into.stamps[name] = op.stamp;
  }
}
