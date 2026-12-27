"use strict";

const fs = require("node:fs");
const path = require("node:path");
require("../assets/js/search.js");
const search = globalThis.MemeSearch;
const read = name => JSON.parse(fs.readFileSync(path.resolve(__dirname, "../data", name), "utf8"));
const translations = read("tag-translations.json");
const facets = read("catalog/facets.json");
const chars = read("manifest.json").map(meta => ({
  meta, tagIndex: search.buildTagIndex(read(meta.tags || meta.subcategories[0].file.replace(/[^/]+$/, "tags.json")), translations),
  subs: new Map(meta.subcategories.map(sub => [sub.id, { meta: sub, items: read(sub.file) }]))
}));
const start = performance.now();
const index = search.catalog(chars, facets.dimensions, read("catalog/sets.json").sets, facets.minCount);
const indexed = performance.now();
module.exports = { search, index, indexMs: indexed - start };
