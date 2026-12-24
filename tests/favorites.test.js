const assert = require("node:assert/strict");
require("../assets/js/favorites.js");

const emptySets = { setAdded: 0, setDuplicate: 0, setUnknown: 0, setInvalid: 0 };
const create = globalThis.NaiFavorites.create;
const canonical = url => typeof url === "string" && url.startsWith("https://example.test/")
  ? url.toLowerCase()
  : null;
function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem(key) { return data.has(key) ? data.get(key) : null; },
    setItem(key, value) { data.set(key, String(value)); }
  };
}
function row(id, url, title = id) { return { item: { id, url, title } }; }

const first = row("m-111111111111111111111111", "https://example.test/a", "A");
const second = row("m-222222222222222222222222", "https://example.test/b", "B");

{
  const storage = memoryStorage();
  const favorites = create(storage, [first, second], canonical);
  assert.equal(favorites.has(first), false);
  assert.equal(favorites.toggle(first), true);
  assert.equal(favorites.has(first), true);
  assert.deepEqual(favorites.rows(), [first]);
  const stored = JSON.parse(storage.getItem("nai-favorites-v2"));
  assert.equal(stored.version, 2);
  assert.equal(stored.items[0].id, first.item.id);
  assert.equal(favorites.toggle(first), false);
  assert.deepEqual(favorites.rows(), []);
  assert.equal(favorites.undo(), true);
  assert.deepEqual(favorites.rows(), [first]);
  assert.equal(favorites.undo(), false);
}

{
  const legacy = [{ charId: "old-role", subId: "static", url: "https://example.test/A", title: "old title", tags: [1] }];
  const storage = memoryStorage({ "nai-favorites": JSON.stringify(legacy) });
  const favorites = create(storage, [first], canonical);
  assert.deepEqual(favorites.rows(), [first]);
  assert.equal(JSON.stringify(legacy), storage.getItem("nai-favorites"));
  assert.equal(JSON.parse(storage.getItem("nai-favorites-v2")).items[0].id, first.item.id);
}

{
  const storage = memoryStorage({ "nai-favorites-v2": JSON.stringify({ version: 2, items: [
    { id: first.item.id, url: first.item.url },
    { id: "m-333333333333333333333333", url: "https://example.test/missing", title: "removed" }
  ] }) });
  const favorites = create(storage, [first], canonical);
  assert.deepEqual(favorites.rows(), [first]);
  assert.equal(favorites.missing(), 1);
  assert.match(favorites.warning(), /待处理/);
  assert.equal(JSON.parse(favorites.exportText()).items.length, 2);
  const unknownIdText = JSON.stringify({ version: 2, items: [
    { id: "m-999999999999999999999999", url: first.item.url }
  ] });
  const otherStorage = memoryStorage();
  const other = create(otherStorage, [first], canonical);
  const unknownIdImport = other.preview(unknownIdText);
  assert.equal(unknownIdImport.unknown, 1);
  unknownIdImport.apply();
  assert.deepEqual(other.rows(), []);
  assert.equal(other.missing(), 1);
}

{
  const storage = memoryStorage();
  const favorites = create(storage, [first, second], canonical);
  const importText = JSON.stringify({ version: 2, items: [
    { id: first.item.id, url: first.item.url },
    { id: second.item.id, url: second.item.url },
    { id: second.item.id, url: second.item.url },
    { id: "m-333333333333333333333333", url: "https://example.test/unknown" },
    { title: "no identity" },
    null
  ] });
  const preview = favorites.preview(importText);
  assert.deepEqual({ added: preview.added, duplicate: preview.duplicate, unknown: preview.unknown, invalid: preview.invalid },
    { added: 3, duplicate: 1, unknown: 1, invalid: 2 });
  assert.deepEqual(preview.apply(), { ...emptySets, added: 3, duplicate: 1, unknown: 1, invalid: 2 });
  assert.deepEqual(favorites.rows(), [first, second]);
  assert.equal(favorites.missing(), 1);
  const repeated = favorites.preview(importText);
  assert.equal(repeated.added, 0);
  assert.equal(repeated.duplicate, 4);
  assert.equal(repeated.apply().added, 0);
  assert.equal(favorites.missing(), 1);
}

{
  const bad = "{broken";
  const storage = memoryStorage({ "nai-favorites-v2": bad });
  const favorites = create(storage, [first], canonical);
  assert.equal(favorites.warning().length > 0, true);
  favorites.toggle(first);
  assert.equal(storage.getItem("nai-favorites-v2"), bad);
  assert.equal(favorites.has(first), true);
  const exported = JSON.parse(favorites.exportText());
  assert.equal(exported.version, 2);
  assert.deepEqual(exported.items.map(item => item.id), [first.item.id]);
}

{
  const storage = {
    getItem() { return null; },
    setItem() { throw new Error("quota exceeded"); }
  };
  const favorites = create(storage, [first, second], canonical);
  favorites.toggle(first);
  favorites.toggle(second);
  favorites.reload();
  assert.deepEqual(favorites.rows(), [first, second]);
  assert.match(favorites.warning(), /保存收藏失败/);
}

{
  const storage = memoryStorage();
  const favorites = create(storage, [first, second], canonical);
  favorites.toggle(first);
  const next = create(storage, [second, first], canonical);
  assert.deepEqual(next.rows(), [first]);
  next.toggle(second);
  favorites.reload();
  assert.deepEqual(favorites.rows(), [first, second]);
}

{
  let writable = true;
  const storage = {
    data: new Map(),
    getItem(key) { return this.data.has(key) ? this.data.get(key) : null; },
    setItem(key, value) { if (!writable) throw new Error("quota exceeded"); this.data.set(key, String(value)); }
  };
  const local = create(storage, [first, second], canonical);
  local.toggle(first);
  writable = false;
  local.toggle(second);
  const exported = JSON.parse(local.exportText());
  assert.equal(exported.version, 2);
  assert.deepEqual(exported.items.map(item => item.id), [first.item.id, second.item.id]);
  const otherTab = create(storage, [first, second], canonical);
  writable = true;
  const third = row("m-333333333333333333333333", "https://example.test/c", "C");
  const remote = create(storage, [first, second, third], canonical);
  remote.toggle(third);
  local.reload();
  assert.deepEqual(local.rows(), [first, second]);
  assert.equal(local.missing(), 1);
  assert.deepEqual(JSON.parse(storage.getItem("nai-favorites-v2")).items.map(item => item.id), [first.item.id, second.item.id, third.item.id]);
  assert.equal(otherTab.reload().length, 3);
}

{
  const storage = memoryStorage({ "nai-favorites-v2": JSON.stringify({ version: 2, items: [
    { id: first.item.id, url: first.item.url }
  ] }) });
  let canonicalCalls = 0;
  const countedCanonical = url => { canonicalCalls += 1; return canonical(url); };
  const favorites = create(storage, [first], countedCanonical);
  canonicalCalls = 0;
  favorites.reload();
  assert.equal(canonicalCalls, 0, "unchanged storage should not rebuild the saved index");
  storage.setItem("nai-favorites-v2", JSON.stringify({ version: 2, items: [
    { id: first.item.id, url: first.item.url },
    { id: second.item.id, url: second.item.url }
  ] }));
  favorites.reload();
  assert.deepEqual(favorites.rows(), [first]);
  assert.equal(favorites.missing(), 1);
}

{
  const storage = memoryStorage();
  const favorites = create(storage, [first], canonical);
  const plan = favorites.preview(JSON.stringify({ version: 2, items: [
    { id: first.item.id, url: first.item.url }
  ] }));
  assert.deepEqual(plan.apply(), { ...emptySets, added: 1, duplicate: 0, unknown: 0, invalid: 0 });
  assert.deepEqual(plan.apply(), { ...emptySets, added: 0, duplicate: 1, unknown: 0, invalid: 0 });
  assert.deepEqual(favorites.rows(), [first]);
}

{
  const storage = memoryStorage();
  const favorites = create(storage, [first], canonical);
  const oversized = favorites.preview(" ".repeat(10 * 1024 * 1024 + 1));
  assert.deepEqual({ added: oversized.added, duplicate: oversized.duplicate, unknown: oversized.unknown, invalid: oversized.invalid },
    { added: 0, duplicate: 0, unknown: 0, invalid: 1 });
  assert.equal(oversized.apply().added, 0);
  assert.equal(storage.getItem("nai-favorites-v2"), null);
  const unsupported = JSON.stringify({ version: 99, items: [] });
  const protectedStorage = memoryStorage({ "nai-favorites-v2": unsupported });
  const protectedFavorites = create(protectedStorage, [first], canonical);
  protectedFavorites.toggle(first);
  assert.equal(protectedStorage.getItem("nai-favorites-v2"), unsupported);
  assert.equal(protectedFavorites.has(first), true);
}

{
  const favorites = create(null, [first], canonical);
  favorites.toggle(first);
  assert.deepEqual(favorites.rows(), [first]);
  assert.match(favorites.warning(), /暂留在当前页面/);
}

{
  const largeRows = Array.from({ length: 2000 }, (_, index) => row(
    "m-" + index.toString(16).padStart(24, "0"), "https://example.test/item-" + index, "item " + index
  ));
  const storage = memoryStorage();
  const favorites = create(storage, largeRows, canonical);
  largeRows.forEach(item => favorites.toggle(item));
  const exported = favorites.exportText();
  const imported = create(memoryStorage(), largeRows, canonical);
  const preview = imported.preview(exported);
  assert.equal(preview.added, largeRows.length);
  assert.equal(preview.invalid, 0);
  preview.apply();
  assert.equal(imported.rows().length, largeRows.length);
}

{
  const legacy = Array.from({ length: 10001 }, (_, index) => ({
    charId: "old", subId: "static", url: "https://example.test/legacy-" + index, title: "legacy " + index
  }));
  const raw = JSON.stringify(legacy);
  const storage = memoryStorage({ "nai-favorites": raw });
  create(storage, [], canonical);
  assert.equal(storage.getItem("nai-favorites"), raw);
  assert.equal(storage.getItem("nai-favorites-v2"), null);
}


{
  const a = { id: "animals", title: "Animals", rows: [first] };
  const b = { id: "other", title: "Other" };
  const index = new Map([[a.id, a], [b.id, b]]);
  const storage = memoryStorage();
  const one = create(storage, [first], canonical, index);
  const two = create(storage, [first], canonical, index);
  assert.equal(one.toggleSet(a), true);
  two.toggle(first);
  assert.equal(two.hasSet(a), true);
  one.toggleSet(b);
  two.reload();
  assert.deepEqual(two.sets(), [b, a]);
  assert.equal(two.toggleSet(a), false);
  assert.deepEqual(two.rows(), [first]);
  assert.equal(two.undo(), true);
  assert.deepEqual(two.sets(), [b, a]);
  const backup = JSON.parse(two.exportText());
  assert.equal(backup.sets[1].rows, undefined);
  backup.sets.push(backup.sets[1], null, { id: "bad/id" }, { id: "bad", title: 1 });
  index.delete(a.id);
  const restored = create(memoryStorage(), [first], canonical, index);
  const plan = restored.preview(JSON.stringify(backup));
  assert.equal(plan.setUnknown, 1);
  assert.deepEqual(plan.apply(), { added: 1, duplicate: 0, unknown: 0, invalid: 0,
    setAdded: 2, setDuplicate: 1, setUnknown: 1, setInvalid: 3 });
  assert.equal(plan.apply().setDuplicate, 3);
  assert.equal(restored.preview(two.exportText()).apply().setAdded, 0);
  assert.deepEqual(restored.missingSets(), [backup.sets[1]]);
  restored.toggleSet(restored.missingSets()[0]);
  assert.deepEqual(restored.missingSets(), []);
  restored.undo();
  const renamed = { id: a.id, title: "New", rows: [second] };
  index.set(a.id, renamed);
  assert.deepEqual(restored.sets(), [b, renamed]);
  assert.deepEqual(restored.rows(), [first]);
  assert.equal(JSON.parse(restored.exportText()).sets[1].title, "New");
}

{
  const raw = JSON.stringify({ version: 2, items: [], sets: [{}] });
  const storage = memoryStorage({ "nai-favorites-v2": raw });
  const favorites = create(storage, [first], canonical);
  favorites.toggle(first);
  assert.equal(storage.getItem("nai-favorites-v2"), raw);
  assert.equal(favorites.preview('{"version":2,"items":[],"sets":{}}').setInvalid, 1);
}

console.log("favorites tests passed");
