import { logger } from "@citation-js/core";
import * as response from "./response.js";
import { parseProp, getLabel } from "./prop.js";
import props from "./props.json" with { type: "json" };
import customProps from "./customProps.json" with { type: "json" };
import ignoredProps from "./ignoredProps.json" with { type: "json" };

/**
 * @access private
 * @memberof module:@citation-js/plugin-wikidata.parsers.entity
 * @param {Array<String>} parts - nested Wikidata properties
 * @param {Object} entity
 * @return {Object} statement
 */
function resolve(parts, { claims }) {
	const [prop, qualifier] = parts[0].split("#");

	if (!claims[prop] || !claims[prop].length) {
		return;
	}

	if (parts.length === 1) {
		if (qualifier) {
			if (claims[prop][0].qualifiers[qualifier]) {
				return claims[prop][0].qualifiers[qualifier].map((value) => ({
					value,
				}));
			}
			return;
		}

		return claims[prop];
	}

	return resolve(parts.slice(1), claims[prop][0].value);
}

/**
 * @access private
 * @memberof module:@citation-js/plugin-wikidata.parsers.entity
 * @param {String} prop_ - Chain of nested Wikidata properties
 * @param {Object} entity
 * @param {Set} unknown
 * @return {Object} statement
 */
function resolveProp(prop_, entity, unknown) {
	const parts = prop_.split(".");
	unknown.delete(parts[0]);

	return resolve(parts, entity);
}

/**
 * @access private
 * @memberof module:@citation-js/plugin-wikidata.parsers.entity
 * @param {Object|String} statement
 * @param {Object} entity
 * @param {Set} unknown
 * @return {module:@citation-js/core~CSL}
 */
function prepareValue(statement, entity, unknown) {
	if (typeof statement !== "object") {
		const value = resolveProp(statement, entity, unknown);
		return value && value[0].value;
	}

	const values = [].concat(
		...statement.props
			.map((prop) => resolveProp(prop, entity, unknown))
			.filter(Boolean),
	);

	if (statement.values === "all") {
		return values[0] && values;
	} else {
		return values[0] && values[0].value;
	}
}

/**
 * @access private
 * @memberof module:@citation-js/plugin-wikidata.parsers.entity
 * @param {Object} entity - The input data
 * @return {module:@citation-js/core~CSL} The formatted input data
 */
export function parseEntity(entity) {
	const unknown = new Set(Object.keys(entity.claims));

	const parsed = (specs) =>
		Object.entries(specs).flatMap(([prop, spec]) => {
			const input = prepareValue(spec, entity, unknown);
			const output = input && parseProp(prop, input, entity);
			return output ? [[prop, output]] : [];
		});

	const fromProps = Object.fromEntries(parsed(props));
	const custom = { QID: entity.id, ...Object.fromEntries(parsed(customProps)) };

	for (const prop of unknown) {
		if (prop in ignoredProps) {
			continue;
		}

		logger.unmapped("[plugin-wikidata]", "property", prop);
	}

	return applyHotFixes({
		id: entity.id,
		custom,
		source: "Wikidata",
		...fromProps,
		title: fromProps.title || getLabel(entity),
	});
}

/**
 * Hot-fix some types. Returns a new object.
 *
 * @access private
 * @memberof module:@citation-js/plugin-wikidata.parsers.entity
 * @param {module:@citation-js/core~CSL} data
 * @return {module:@citation-js/core~CSL}
 */
function applyHotFixes(data) {
	// P921 (main subject) is used for review subjects and keywords
	const dropped = new Set();
	switch (data.type) {
		case "keyword":
			["reviewed-title", "reviewed-author", "hypothesis"].forEach((key) =>
				dropped.add(key),
			);
			break;
		case data["reviewed-title"]:
		case data["reviewed-author"]:
			["keyword", "hypothesis"].forEach((key) => dropped.add(key));
			break;
		case data["hypothesis"]:
			["reviewed-title", "reviewed-author", "keyword"].forEach((key) =>
				dropped.add(key),
			);
			break;
	}

	if (typeof data["part-number"] === "number") {
		dropped.add("part-title");
	} else if (typeof data["part-title"] === "string") {
		dropped.add("part-number");
	}

	// a conference paper beats a personal communication
	const type = data["event-title"]
		? "paper-conference"
		: data.recipient
			? "personal_communication"
			: data.type;

	if (type !== "chapter" && data["chapter-number"]) {
		dropped.add("chapter-number");
	}

	const kept = Object.fromEntries(
		Object.entries(data).filter(([key]) => !dropped.has(key)),
	);

	return {
		...kept,
		...(type !== data.type && { type }),
		...(data["original-author"] && !data.author && {
			author: data["original-author"],
		}),
	};
}

/**
 * Asynchronously parse entities from an API response.
 *
 * @access protected
 * @method parseAsync
 * @memberof module:@citation-js/plugin-wikidata.parsers.entity
 * @param {Object} data - The input data
 * @return {Promise<Array<module:@citation-js/core~CSL>>} The formatted input data
 */
export async function parseEntitiesAsync({ entities }) {
	return (await response.parseAsync(entities)).map(parseEntity);
}

/**
 * Parse entities from an API response.
 *
 * @access protected
 * @method parse
 * @memberof module:@citation-js/plugin-wikidata.parsers.entity
 * @param {Object} data - The input data
 * @return {Array<module:@citation-js/core~CSL>} The formatted input data
 */
export function parseEntities({ entities }) {
	return response.parse(entities).map(parseEntity);
}

export {
	parseEntities as parse,
	parseEntitiesAsync as parseAsync,
	parseEntities as default,
};
