// Package schema declares every synced entity type.
//
// This is the only place a type is declared. The server validates writes
// against it, and `make generate` turns it into web/src/schema.gen.ts for the
// web app.
package schema

import (
	"bytes"
	"encoding/json"
	"fmt"
	"unicode/utf16"
)

// Kind is the type of a field's value. Every field may also be null, which
// means "back to the default".
type Kind string

const (
	String Kind = "string" // default ""
	Number Kind = "number" // default null
	Bool   Kind = "bool"   // default false
	Ref    Kind = "ref"    // id of another entity, default null
)

// DeletedField is implicit on every type. Deleting is an ordinary field write,
// so it is resolved like any other edit.
const DeletedField = "deleted"

const defaultMaxLength = 500

// Length is how long a string is for the web app, in UTF-16 units.
func Length(s string) int { return len(utf16.Encode([]rune(s))) }

// Field is one independently merged value.
type Field struct {
	Name string
	Kind Kind
	Max  int // longest string in UTF-16 units, 0 means 500
}

// MaxLength is the longest string the field accepts.
func (f Field) MaxLength() int {
	if f.Max == 0 {
		return defaultMaxLength
	}
	return f.Max
}

// Type is a synced entity type.
//
// Entities live in a scope, the unit of sharing. A Root type creates its own
// scope: a plan is the root of the scope holding its children, rules and so on.
// All other entities belong to the scope named when they are created, and never
// move.
type Type struct {
	Name   string
	Root   bool
	Fields []Field
}

// Types lists every synced type. Fields and types may be added freely, but
// never renamed, removed or given another kind: devices can hold old edits.
//
// Dates are text such as "2026-12-24", the same day in every time zone. Parents
// go by number, 0 or 1, as every plan has exactly two.
var Types = []Type{
	// A family's plan, which people share. Everything below is in its scope.
	// web/src/plan/model.ts reads and writes it.
	{Name: "plan", Root: true, Fields: []Field{
		{Name: "name", Kind: String, Max: 100},
		// Days are counted from here, on top of the state* fields of the
		// children. Leave before it is only a record. "" counts everything.
		{Name: "stateDate", Kind: String, Max: 10},
		// The plan is settled until and including this day, so the days that are
		// left are suggested after it. "" suggests them after the last leave.
		{Name: "fixedUntil", Kind: String, Max: 10},
	}},
	// One of the two parents. Its id is made of the plan's and the number, so
	// that nobody makes a third. They needn't be users.
	{Name: "parent", Fields: []Field{
		{Name: "parent", Kind: Number},
		{Name: "name", Kind: String, Max: 100},
		{Name: "salary", Kind: Number}, // kronor per month, before tax
		{Name: "kommun", Kind: String, Max: 100},
		{Name: "forsamling", Kind: String, Max: 100},
		{Name: "churchTax", Kind: Bool},
	}},
	{Name: "child", Fields: []Field{
		{Name: "name", Kind: String, Max: 100},
		{Name: "birthDate", Kind: String, Max: 10},
		{Name: "births", Kind: Number}, // 2 for twins, who share their days
		{Name: "preschoolDate", Kind: String, Max: 10},
		// Days that each parent took before what's in the plan.
		{Name: "usedSjuk0", Kind: Number},
		{Name: "usedLagsta0", Kind: Number},
		{Name: "usedSjuk1", Kind: Number},
		{Name: "usedLagsta1", Kind: Number},
		// All days that each parent took before the plan's stateDate. They
		// replace the used* fields when there is such a date.
		{Name: "stateSjuk0", Kind: Number},
		{Name: "stateLagsta0", Kind: Number},
		{Name: "stateSjuk1", Kind: Number},
		{Name: "stateLagsta1", Kind: Number},
		{Name: "stateDouble", Kind: Number}, // of them, days that both took at once
		{Name: "stateSince4", Kind: Number}, // of them, days since the fourth birthday
		{Name: "createdAt", Kind: Number},
	}},
	// What an employer pays on top during leave.
	{Name: "topup", Fields: []Field{
		{Name: "parent", Kind: Number},
		{Name: "child", Kind: Ref},
		{Name: "pct", Kind: Number},
		{Name: "months", Kind: Number},
		// Months with top-up before the month of the plan's stateDate. Null
		// counts them from the leave in the plan.
		{Name: "stateMonths", Kind: Number},
		{Name: "createdAt", Kind: Number},
	}},
	// A period in which a parent takes so many days a week for a child.
	{Name: "rule", Fields: []Field{
		{Name: "parent", Kind: Number},
		{Name: "child", Kind: Ref},
		{Name: "start", Kind: String, Max: 10},
		{Name: "end", Kind: String, Max: 10},
		{Name: "daysPerWeek", Kind: Number},
		// What the parent does on the other weekdays: "work", "home", or "" for
		// at home until the child starts preschool.
		{Name: "rest", Kind: String, Max: 10},
		{Name: "createdAt", Kind: Number},
	}},
	// How many of the remaining days to take in a year.
	{Name: "yearGoal", Fields: []Field{
		{Name: "child", Kind: Ref},
		{Name: "year", Kind: Number},
		{Name: "days", Kind: Number},
		{Name: "createdAt", Kind: Number},
	}},
	// What someone painted on a day of a parent's calendar. Its id is made of
	// the plan's, the date and the parent, so that two people can paint at the
	// same time, and only the same day of the same parent is one thing.
	{Name: "day", Fields: []Field{
		{Name: "date", Kind: String, Max: 10},
		{Name: "parent", Kind: Number},
		{Name: "vacation", Kind: Bool},
		{Name: "leave", Kind: String, Max: 64}, // "" to go by the rules, "off", or the id of a child
		{Name: "rest", Kind: String, Max: 10},  // "" to go by the rules, "work" or "home", on a weekday without leave
	}},
}

// Lookup finds a type by name.
func Lookup(name string) (Type, bool) {
	for _, t := range Types {
		if t.Name == name {
			return t, true
		}
	}
	return Type{}, false
}

// Validate checks a partial set of field values.
func (t Type) Validate(values map[string]json.RawMessage) error {
	if len(values) == 0 {
		return fmt.Errorf("%s: no fields", t.Name)
	}
	for name, raw := range values {
		f, ok := t.field(name)
		if !ok {
			return fmt.Errorf("%s: unknown field %q", t.Name, name)
		}
		if err := f.validate(raw); err != nil {
			return fmt.Errorf("%s.%s: %w", t.Name, name, err)
		}
	}
	return nil
}

func (t Type) field(name string) (Field, bool) {
	if name == DeletedField {
		return Field{Name: DeletedField, Kind: Bool}, true
	}
	for _, f := range t.Fields {
		if f.Name == name {
			return f, true
		}
	}
	return Field{}, false
}

func (f Field) validate(raw json.RawMessage) error {
	if len(raw) == 0 {
		return fmt.Errorf("missing value")
	}
	if bytes.Equal(raw, []byte("null")) {
		return nil
	}
	switch f.Kind {
	case String, Ref:
		var s string
		if err := json.Unmarshal(raw, &s); err != nil {
			return fmt.Errorf("want a string")
		}
		if n := Length(s); n > f.MaxLength() {
			return fmt.Errorf("too long: %d characters, at most %d", n, f.MaxLength())
		}
	case Number:
		var n float64
		if err := json.Unmarshal(raw, &n); err != nil {
			return fmt.Errorf("want a number")
		}
	case Bool:
		var b bool
		if err := json.Unmarshal(raw, &b); err != nil {
			return fmt.Errorf("want a boolean")
		}
	default:
		return fmt.Errorf("unhandled kind %q", f.Kind)
	}
	return nil
}
