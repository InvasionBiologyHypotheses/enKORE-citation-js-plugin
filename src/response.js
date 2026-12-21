import wdk from "wikidata-sdk";
import { parse as fetch, parseAsync as fetchAsync } from "./api.js";
import { parse as getUrls } from "./id.js";

/**
 * @access private
 * @namespace response
 * @memberof module:@citation-js/plugin-wikidata.parsers
 */

const SIMPLIFY_OPTS = {
	keepQualifiers: true,
	timeConverter: "simple-day",
};

const FETCH_PLACE = {
	P17: null,
};

const FETCH_PUBLISHER = {
	// publisher-place
	P740: FETCH_PLACE,
	P159: FETCH_PLACE,
};

const FETCH_ADDITIONAL = {
	// name variables
	P50: null,
	P57: null,
	P58: null,
	P86: null,
	P98: null,
	P110: null,
	P162: null,
	P170: null,
	P175: null,
	P178: null,
	P371: null,
	P488: null,
	P655: null,
	P664: null,
	P1431: null,
	P1640: null,
	P1817: null,
	P2438: null,
	P5030: null,

	// keyword & reviewed-title
	P921: {
		// reviewed-author
		P50: null,
		// hypothesis
		P31: null,
	},

	// language
	P407: null,
	P364: null,

	// publisher
	P123: FETCH_PUBLISHER,

	// original
	P629: {
		P50: null,
		P123: FETCH_PUBLISHER,
	},

	// medium
	P437: null,
	P186: null,

	// collection-title
	P179: {
		// collection-editor
		P98: null,
	},

	// container-title
	P1433: {
		// event
		P4745: {
			// event-place
			P276: FETCH_PLACE,
		},
	},

	// other container-title (has no event)
	P361: {
		P50: null,
	},
};

/**
 * Ids of the entities that the claims of an entity point to, for the
 * properties named in a fetch spec.
 *
 * @memberof module:@citation-js/plugin-wikidata.parsers.response
 * @param {Object} entity
 * @param {Object|null} spec - properties to follow (see FETCH_ADDITIONAL)
 * @return {Array<String>}
 */
function referencedIds(entity, spec) {
	if (!spec || !entity) {
		return [];
	}

	return Object.keys(entity.claims)
		.filter((prop) => prop in spec)
		.flatMap((prop) =>
			entity.claims[prop]
				.filter(({ value }) => value)
				.map(({ value }) => value.id || value),
		);
}

/**
 * One level further down: the (id, spec) pairs that are reachable from a
 * list of (id, spec) pairs and still have something to fetch.
 *
 * @memberof module:@citation-js/plugin-wikidata.parsers.response
 * @param {Array<[String, Object]>} frontier
 * @param {Object<String,Object>} cache
 * @return {Array<[String, Object]>}
 */
function descend(frontier, cache) {
	return frontier.flatMap(([id, spec]) => {
		const entity = cache[id];
		if (!entity) {
			return [];
		}

		return Object.keys(entity.claims)
			.filter((prop) => prop in spec && spec[prop])
			.flatMap((prop) =>
				entity.claims[prop]
					.filter(({ value }) => value)
					.map(({ value }) => [value.id || value, spec[prop]]),
			);
	});
}

/**
 * Ids of a frontier that still have to be fetched, without duplicates.
 *
 * @memberof module:@citation-js/plugin-wikidata.parsers.response
 * @param {Array<[String, Object]>} frontier
 * @param {Object<String,Object>} cache
 * @return {Array<String>}
 */
function missingIds(frontier, cache) {
	const needed = frontier.flatMap(([id, spec]) => referencedIds(cache[id], spec));
	return needed.filter((id, i) => !(id in cache) && needed.indexOf(id) === i);
}

/**
 * Copy of an entity in which the claims named in the fetch spec hold the
 * referenced entities (themselves linked) instead of their ids. Nothing is
 * modified; the cache is only read.
 *
 * @memberof module:@citation-js/plugin-wikidata.parsers.response
 * @param {Object} entity
 * @param {Object|null} spec
 * @param {Object<String,Object>} cache
 * @return {Object}
 */
function link(entity, spec, cache) {
	if (!spec) {
		return entity;
	}

	const claims = Object.fromEntries(
		Object.entries(entity.claims).map(([prop, list]) => [
			prop,
			prop in spec ? list.map((claim) => linkClaim(claim, spec[prop], cache)) : list,
		]),
	);

	return { ...entity, claims };
}

function linkClaim(claim, spec, cache) {
	if (claim.value && claim.value.id) {
		return claim;
	}

	const target = cache[claim.value];
	// a missing target (deleted or redirected entity) leaves the value undefined
	return { ...claim, value: target && link(target, spec, cache) };
}

/**
 * @param {Object} entities
 * @return {Object<String,Object>} simplified copies of the entities
 */
function simplifyEntities(entities) {
	const simplified = wdk.simplify.entities(entities, SIMPLIFY_OPTS);

	return Object.fromEntries(
		Object.entries(simplified).map(([id, entity]) => {
			const claims = entities[id].claims;
			if (!claims.P348) {
				return [id, entity];
			}

			const allVersions = wdk.simplify
				.propertyClaims(claims.P348, {
					...SIMPLIFY_OPTS,
					keepNonTruthy: true,
					keepRank: true,
				})
				.filter((claim) => claim.rank !== "deprecated");

			return [
				id,
				{ ...entity, claims: { ...entity.claims, "P348:all": allVersions } },
			];
		}),
	);
}

/**
 * @param {String} response - JSON text of an API response
 * @return {Object<String,Object>} simplified entities
 */
function parseResponse(response) {
	return simplifyEntities(JSON.parse(response).entities);
}

/**
 * @param {Object<String,Object>} cache
 * @param {Array<String>} ids
 * @return {Array<String>} API URLs
 */
function urlsFor(ids, cache) {
	return getUrls(ids.filter((id) => !(id in cache)));
}

/**
 * Link each requested entity with the entities it needs.
 *
 * @memberof module:@citation-js/plugin-wikidata.parsers.response
 * @param {Object} entities - the requested entities
 * @param {Object<String,Object>} cache - every entity fetched
 * @return {Object<String,Object>} linked entities by id
 */
function finish(entities, cache) {
	return Object.fromEntries(
		Object.keys(entities).map((id) => [
			id,
			cache[id] && link(cache[id], FETCH_ADDITIONAL, cache),
		]),
	);
}

/**
 * @memberof module:@citation-js/plugin-wikidata.parsers.response
 * @param {Object} entities
 * @return {Object<String,module:@citation-js/core~CSL>}
 */
export function fillCache(entities) {
	let cache = simplifyEntities(entities);
	let frontier = Object.keys(entities).map((id) => [id, FETCH_ADDITIONAL]);

	while (frontier.length) {
		const urls = urlsFor(missingIds(frontier, cache), cache);
		const fetched = urls.map((url) => parseResponse(fetch(url)));
		cache = Object.assign({}, cache, ...fetched);
		frontier = descend(frontier, cache);
	}

	return finish(entities, cache);
}

/**
 * @memberof module:@citation-js/plugin-wikidata.parsers.response
 * @param {Object} entities
 * @return {Array<module:@citation-js/core~CSL>}
 */
export function parse(entities) {
	const linked = fillCache(entities);
	return Object.keys(entities).map((id) => linked[id]);
}

/**
 * @memberof module:@citation-js/plugin-wikidata.parsers.response
 * @param {Object} entities
 * @return {Promise<Object<String,module:@citation-js/core~CSL>>}
 */
export async function fillCacheAsync(entities) {
	let cache = simplifyEntities(entities);
	let frontier = Object.keys(entities).map((id) => [id, FETCH_ADDITIONAL]);

	while (frontier.length) {
		const urls = urlsFor(missingIds(frontier, cache), cache);
		const fetched = await Promise.all(
			urls.map(async (url) => parseResponse(await fetchAsync(url))),
		);
		cache = Object.assign({}, cache, ...fetched);
		frontier = descend(frontier, cache);
	}

	return finish(entities, cache);
}

/**
 * @memberof module:@citation-js/plugin-wikidata.parsers.response
 * @param {Object} entities
 * @return {Promise<Array<module:@citation-js/core~CSL>>}
 */
export async function parseAsync(entities) {
	const linked = await fillCacheAsync(entities);
	return Object.keys(entities).map((id) => linked[id]);
}
