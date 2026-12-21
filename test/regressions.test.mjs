// Offline regression tests (no network): run with `npm run test:regressions`.
import test from "node:test";
import assert from "node:assert";
import { formats } from "../src/index.js";
import * as entity from "../src/entity.js";

const snak = (property, datavalue) => ({
	mainsnak: { snaktype: "value", property, datavalue },
	type: "statement",
	rank: "normal",
});
const str = (property, value) => snak(property, { value, type: "string" });
const mono = (property, text) =>
	snak(property, { value: { text, language: "en" }, type: "monolingualtext" });

const work = (claims) => ({
	entities: {
		Q1: {
			id: "Q1",
			type: "item",
			labels: { en: { language: "en", value: "A label" } },
			claims,
		},
	},
});

test("@wikidata/array+object merges responses", () => {
	const parser = formats["@wikidata/array+object"];
	const merged = parser.parse([
		{ success: 1, entities: { Q1: { id: "Q1" } } },
		{ success: 1, entities: { Q2: { id: "Q2" } } },
	]);
	assert.deepStrictEqual(Object.keys(merged.entities), ["Q1", "Q2"]);
});

test("items with a version (P348) are parsed (was: simplify is not defined)", () => {
	const [csl] = entity.parse(
		work({ P1476: [mono("P1476", "Some software")], P348: [str("P348", "1.0")] }),
	);
	assert.strictEqual(csl.title, "Some software");
});

test("an unparseable author name becomes a literal name (was: reading 'split')", () => {
	const [csl] = entity.parse(
		work({ P1476: [mono("P1476", "T")], P2093: [str("P2093", "Simone Ravetto \u00a0Enri")] }),
	);
	assert.deepStrictEqual(csl.author, [{ given: "Simone Ravetto", family: "Enri" }]);
});

const deepFreeze = (value) => {
	if (value && typeof value === "object") {
		Object.values(value).forEach(deepFreeze);
		Object.freeze(value);
	}
	return value;
};

test("input is not modified (frozen input parses, result is a new object)", () => {
	const input = deepFreeze(
		work({
			P1476: [mono("P1476", "Frozen")],
			P348: [str("P348", "2.0")],
			P2093: [str("P2093", "Jane Doe")],
		}),
	);
	const [first] = entity.parse(input);
	const [second] = entity.parse(input);
	assert.strictEqual(first.title, "Frozen");
	assert.deepStrictEqual(first, second);
	assert.notStrictEqual(first, second);
});
