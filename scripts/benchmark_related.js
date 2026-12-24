#!/usr/bin/env node
"use strict";

// Offline review fixture. Redirect stdout to keep a fixed baseline before tuning.
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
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
const buckets = new Map();
const groups = [[], [], []];
const strict = new Map();
for (const row of index.rows) {
  const keys = [...index.terms.keys(), "keywords"].flatMap(key =>
    (row.item.info?.[key] || []).map(value => key + ":" + value));
  strict.set(row, keys);
  for (const key of keys) {
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(row);
  }
}
const latency = [];
let covered = 0;
for (const row of index.rows) {
  const scores = new Map();
  for (const key of strict.get(row)) {
    const others = buckets.get(key);
    for (const other of others) if (other !== row) scores.set(other, (scores.get(other) || 0) + 1 / others.length);
  }
  const t = performance.now();
  const similar = search.similar?.(index, row, 3) || [];
  latency.push(performance.now() - t);
  const ids = similar.map(hit => hit.row.item.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.ok(ids.length <= 3 && ids.every(id => id !== row.item.id && index.byId.has(id)));
  if (ids.length) covered++;
  groups[row.sets.length ? 0 : scores.size ? 1 : 2].push({
    id: row.item.id,
    series: search.related(index, row, 3).map(other => other.item.id),
    strict: [...scores].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([other]) => other.item.id),
    similar: similar.map(hit => ({ id: hit.row.item.id, reason: hit.reason }))
  });
}
latency.sort((a, b) => a - b);
console.error({ counts: groups.map(g => g.length), covered, indexMs: indexed - start,
  p95Ms: latency[Math.floor(latency.length * 0.95)] });
const offset = Number(process.argv[2] || 0);
assert.ok(Number.isSafeInteger(offset) && offset >= 0);
const sample = groups.flatMap((group, i) => {
  group.sort((a, b) => a.id.localeCompare(b.id));
  const size = Math.min(group.length, [30, 30, 40][i]);
  return Array.from({ length: size }, (_, j) => group[(Math.floor(j * group.length / size) + offset) % group.length]);
});
console.log(JSON.stringify(sample, null, 2));
