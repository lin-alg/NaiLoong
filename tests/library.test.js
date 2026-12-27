const assert = require("node:assert/strict");
require("../assets/js/search.js");
const search = globalThis.MemeSearch;
const tags = search.buildTagIndex({ smile: { 0: "轻松", 1: "大笑" } });
const school = search.buildTagIndex({ education: { 0: "大学" } });
function role(id, name, tagIndex, items) {
  const subcategories = Object.keys(items).map(id => ({ id, name: id }));
  return { meta: { id, name, subcategories }, tagIndex,
    subs: new Map(subcategories.map(meta => [meta.id, { meta, items: items[meta.id] }])) };
}
const chars = [
  role("frog", "奶蛙", tags, {
    animated: [{ title: "奶蛙跳舞", url: "a", tags: [1] }],
    static: [{ title: "奶茄", url: "b", tags: [0] }, { title: "ABC？", url: "c", tags: [null] }]
  }),
  role("school", "奶校徽", school, {
    static: ["d", "e"].map(url => ({ title: "南京农业大学奶校徽", url, tags: [0] }))
  }),
  role("other", "其他", tags, { animated: [{ title: "奶海豚摸肚皮", url: "f", tags: [0] }] })
];
const index = search.catalog(chars);
const thresholdDimension = { id: "reaction", values: [{ id: "laugh" }, { id: "question" }] };
const thresholdCounts = { reaction: new Map([["laugh", 2], ["question", 1]]) };
assert.deepEqual(search.facetValues({ minCount: 2 }, thresholdDimension, thresholdCounts).map(value => value.id), ["laugh"]);
assert.deepEqual(search.facetValues({ minCount: 2 }, thresholdDimension, thresholdCounts, ["question"]).map(value => value.id), ["laugh", "question"]);
assert.deepEqual(search.facetValues({ minCount: 25 }, thresholdDimension, thresholdCounts, [], true).map(v => v.id),
  ["laugh", "question"], "small collections can filter by any represented concept");
const run = (q, filters = {}) => search.query(index.rows, q, filters);
assert.equal(run("奶茄").rows[0].subId, "static");
assert.equal(run("奶海豚").rows[0].charMeta.id, "other");
assert.equal(run("南京农业大学奶校徽").rows.length, 2);
assert.equal(run("大学").rows[0].tagIndex, school);
assert.equal(run("轻松").rows.length, 2);
assert.equal(run("奶蛙、奶茄，奶茄").rows.length, 1);
assert.equal(run(" ａｂC? ").rows.length, 1);
assert.equal(run("[<>]").rows.length, 0);
assert.equal(run("").rows.length, 6);
assert.equal(new Set(run("").rows.slice(0, 3).map(r => r.charMeta.id)).size, 3);
const empty = run("奶茄", { media: ["animated"] });
assert.equal(empty.rows.length, 0);
assert.equal(empty.counts.media.get("static"), 1);
assert.equal(empty.relaxed.media, 1);
assert.equal(empty.textMatches, 1);
assert.equal(run("", { role: ["frog", "school"], media: ["static"] }).rows.length, 4);
assert.equal(run("", { role: ["frog"], "tag:smile": ["0", "1"] }).rows.length, 2);
assert.equal(run("", { role: ["school"], "tag:smile": ["0"] }).rows.length, 0);
assert.equal(search.page(index.rows, 50, 4).items.length, 2);
require("../assets/js/library-route.js");
const route = globalThis.LibraryRoute;
const parse = hash => route.parse(hash, index);
const eggplant = run("奶茄").rows[0];
const tagLinks = route.tagLinks(eggplant, index, 16);
assert.deepEqual(parse(tagLinks.get("轻松")).filters, { role: ["frog"], "tag:smile": ["0"] });
assert.deepEqual(parse(tagLinks.get("奶蛙")).filters, { role: ["frog"] });
const withInfo = { ...eggplant, item: { ...eggplant.item, info: { form: ["food"], aliases: ["茄子"], keywords: ["#蔬菜"] } } };
const facetIndex = search.catalog(chars, [{ id: "form", values: [{ id: "food", zh: "食物" }] }]);
const links = route.tagLinks(withInfo, facetIndex, 32);
assert.deepEqual(route.parse(links.get("食物"), facetIndex).filters, { form: ["food"] });
assert.equal(parse(links.get("茄子")).query, "茄子");
assert.equal(parse(links.get("#蔬菜")).query, "#蔬菜");
assert.equal(parse(links.get("#蔬菜")).pageSize, 32);
assert.deepEqual(parse("#/frog/static").filters, { role: ["frog"], media: ["static"] });
assert.deepEqual(parse("#/other").filters, { role: ["other"] });
assert.equal(parse("#gallery").view, "library");
assert.equal(parse("#favorites").view, "favorites");
assert.equal(route.format(parse("#favorites?tab=sets&q=abc")), "#favorites?tab=sets&q=abc");
assert.equal(route.format(parse("#favorites?tab=images")), "#favorites?tab=images");
assert.equal(route.format(parse("#favorites?tab=unknown")), "#favorites");
assert.equal(route.format(parse("#library?tab=sets")), "#library");
assert.equal(parse("#discover").view, "discover");
assert.equal(route.format(parse("#discover")), "#discover");
assert.equal(route.format(parse("#discover?q=abc&kind=series")), "#discover?q=abc&kind=series");
assert.equal(route.format(parse("#discover?kind=unknown")), "#discover");
assert.equal(parse("#/missing").invalid, true);
assert.equal(parse("#library?size=999&page=-8").page, 1);
assert.equal(parse("#library?size=999").pageSize, 16);
assert.equal(parse("#library?role=%zz").invalid, true);
const state = parse("#library?role=frog&role=frog&tag=smile.1&q=奶蛙%26%23&page=2&size=4");
assert.deepEqual(state.filters, { role: ["frog"], "tag:smile": ["1"] });
assert.deepEqual(parse(route.format(state)), state);
assert.equal(route.format(parse("#gallery")), "#library");
const expanded = parse("#library?page=3&batches=2&size=8");
assert.equal(expanded.batches, 2);
assert.deepEqual(parse(route.format(expanded)), expanded);
assert.equal(parse("#library?batches=500").batches, undefined);
assert.equal(parse("#library?batches=-2").batches, undefined);

// Isolated catalog fixture for ranking, concepts, collections, aliases and route facets.
const concepts = [
  { id: "reaction", values: [
    { id: "laugh", zh: "大笑", en: "laugh", synonyms: ["哈哈", "joyful"] }
  ] },
  { id: "topic", values: [
    { id: "celebration", zh: "庆祝", en: "celebration", synonyms: ["party"] }
  ] }
];
const customTags = search.buildTagIndex({ customMood: { 7: "胜利", 8: "平静" } }, { customMood: { zh: "自定义情绪" } });
const ranked = search.catalog([
  role("hero", "英雄", customTags, {
    static: [
      { id: "exact", title: "胜利", url: "exact", tags: [8], info: { reaction: ["laugh"], topic: ["celebration"] } },
      { id: "alias", title: "普通图", url: "alias", tags: [null], info: { aliases: ["胜利"] } },
      { id: "caption", title: "另一张", url: "caption", tags: [null], info: { caption: "胜利" } },
      { id: "keyword", title: "还有一张", url: "keyword", tags: [null], info: { keywords: ["胜利"] } },
      { id: "tagged", title: "最后一张", url: "tagged", tags: [7] },
      { id: "described", title: "无关标题", url: "described", tags: [null], info: { description: "胜利" } }
    ],
    gesture: [
      { id: "cross-role", title: "共享姿势", url: "cross", tags: [8], info: { alsoRoles: ["sidekick"] } },
      { id: "grouped", title: "庆典动作", url: "group", tags: [null] }
    ]
  }),
  role("sidekick", "伙伴", customTags, { animated: [{ id: "partner", title: "伙伴挥手", url: "partner", tags: [null] }] })
], concepts, [{
  id: "celebration-set", title: "庆典合集", members: [
    { id: "grouped", group: "开场", terms: ["派对"] },
    { id: "cross-role", group: "谢幕", terms: ["共同演出"] },
    { id: "does-not-exist", group: "忽略" }
  ]
}]);
const rankedRun = (q, filters = {}) => search.query(ranked.rows, q, filters);
const exactRow = ranked.byId.get("exact");
assert.equal(ranked.rows.length, 9);
assert.deepEqual(rankedRun("胜利").rows.slice(0, 5).map(row => row.item.id), [
  "exact", "alias", "caption", "keyword", "tagged"
]);
assert.equal(rankedRun("胜利").rows.at(-1).item.id, "described");
assert.equal(rankedRun("哈哈").rows[0].item.id, "exact");
assert.deepEqual(rankedRun("英雄胜利").rows.map(row => row.item.id), ["alias", "keyword"]);
assert.equal(rankedRun("雄胜利").rows.length, 0);
assert.equal(rankedRun("joyful").rows[0].item.id, "exact");
assert.equal(rankedRun("party").rows[0].item.id, "exact");
assert.deepEqual(exactRow.facets.reaction, ["laugh"]);
assert.deepEqual(exactRow.facets.topic, ["celebration"]);
assert.equal(rankedRun("大笑").rows[0].item.id, "exact");
assert.equal(rankedRun("庆祝").rows[0].item.id, "exact");
assert.equal(rankedRun("共享", { role: ["sidekick"] }).rows[0].item.id, "cross-role");
assert.equal(rankedRun("共享", { role: ["hero"] }).rows[0].item.id, "cross-role");
assert.deepEqual(rankedRun("庆典合集").rows.map(row => row.item.id), ["cross-role", "grouped"]);
assert.equal(rankedRun("开场").rows[0].item.id, "grouped");
assert.equal(rankedRun("共同演出").rows[0].item.id, "cross-role");

// Related terms are deliberately weaker than every direct field, even across pages.
{
  const legacy = search.buildTagIndex({ mood: { 0: "大笑" } }, { mood: { zh: "情绪", filterOnly: true } });
  const demo = search.catalog([role("one", "主角", legacy, {
    static: [
      { title: "路过", tags: [0], info: { related: ["睡觉", "刷手机"] } },
      { title: "午睡", info: { keywords: ["睡觉"], related: ["下班"] } },
      { title: "睡觉", info: { scene: ["commute"] } },
      { title: "heartbroken" }, { title: "OK" },
      { title: "奶马桶", info: { keywords: ["马桶"] } },
      { title: "绷住——by：摸鱼" }
    ],
    animated: [{ title: "赶车", info: { scene: ["commute"], keywords: ["下班"] } }]
  })], [{ id: "scene", values: [
    { id: "commute", zh: "通勤", related: ["下班"] }
  ] }]);
  const lookup = (q, filters) => search.query(demo.rows, q, filters);
  const sleep = lookup("睡觉");
  assert.equal(sleep.directCount, 2);
  assert.deepEqual(sleep.rows.map(r => r.item.title), ["睡觉", "午睡", "路过"]);
  assert.equal(lookup("主角 睡觉").directCount, 2);
  assert.equal(lookup("刷手机").directCount, 0);
  assert.equal(lookup("下班").directCount, 1);
  assert.equal(lookup("下班").rows.length, 3);
  assert.equal(lookup("下班", { media: ["static"] }).directCount, 0);
  assert.equal(lookup("下班", { media: ["static"] }).counts.media.get("animated"), 1);
  assert.equal(lookup("ＯＫ").rows.length, 1);
  assert.equal(lookup("奶马").rows.length, 0);
  assert.equal(lookup("马桶").rows.length, 1);
  assert.equal(lookup("摸鱼").rows.length, 0);
  assert.equal(lookup("大笑").rows.length, 0);
  assert.equal(lookup("", { role: ["one"], "tag:mood": ["0"] }).rows.length, 1);
}
assert.deepEqual(ranked.setById.get("celebration-set").rows.map(row => row.item.id), ["grouped", "cross-role"]);
assert.deepEqual(rankedRun("", { role: ["sidekick"] }).rows.map(row => row.item.id).sort(), ["cross-role", "partner"]);

// Counts describe available values after all other selected dimensions are applied.
const combo = rankedRun("", { role: ["hero"], media: ["static"], "tag:customMood": ["8"] });
assert.deepEqual(combo.rows.map(row => row.item.id), ["exact"]);
assert.deepEqual([...combo.counts.role.keys()], ["hero"]);
assert.deepEqual([...combo.counts.media.keys()].sort(), ["static", "unknown"]);
assert.deepEqual([...combo.counts["tag:customMood"].keys()].sort(), ["7", "8"]);
const relaxedTag = rankedRun("", { role: ["hero"], media: ["static"], "tag:customMood": ["missing"] });
assert.equal(relaxedTag.rows.length, 0);
assert.deepEqual([...relaxedTag.counts["tag:customMood"].keys()].sort(), ["7", "8"]);
assert.equal(relaxedTag.counts["tag:customMood"].get("8"), 1);

const customParse = hash => route.parse(hash, ranked);
assert.deepEqual(customParse("#/hero/gesture").filters, { role: ["hero"], sub: ["gesture"] });
assert.deepEqual(ranked.byId.get("cross-role").facets.media, ["unknown"]);
assert.deepEqual(customParse("#/hero/static").filters, { role: ["hero"], media: ["static"] });
assert.deepEqual(customParse("#library?role=hero&reaction=laugh&topic=celebration&media=unknown").filters,
  { role: ["hero"], media: ["unknown"], reaction: ["laugh"], topic: ["celebration"] });
assert.equal(customParse("#set/celebration-set?group=开场").view, "set");
assert.deepEqual(customParse("#set/celebration-set?group=开场").filters, { "group:celebration-set": ["开场"] });
assert.equal(customParse("#set/missing").invalid, true);
assert.equal(customParse("#library?role=absent").invalid, true);
assert.equal(customParse("#library?role=hero&sub=absent").invalid, true);
assert.equal(customParse("#library?role=hero&tag=customMood.999").invalid, true);
assert.equal(customParse("#library?role=hero&media=video").invalid, true);
assert.equal(customParse("#library?reaction=unknown").invalid, true);
assert.equal(customParse("#library?group=开场").filters["group:celebration-set"], undefined);
assert.equal(customParse("#library?page=3x").page, 1);
assert.equal(customParse("#library?page=9007199254740992").page, 1);
assert.equal(customParse("#library?size=4").pageSize, 4);
const legacyRoute = customParse("#/hero/static?category=static");
assert.deepEqual(legacyRoute.filters, { role: ["hero"], media: ["static"] });
assert.equal(legacyRoute.invalid, false);

assert.deepEqual(search.page(ranked.rows, 1, 4), {
  number: 1, pages: 3, start: 0, items: ranked.rows.slice(0, 4)
});
assert.equal(search.page(ranked.rows, 2, 4).items.length, 4);
assert.equal(search.page(ranked.rows, 3, 4).items.length, 1);
assert.equal(search.page(ranked.rows, 0, 4).number, 1);
assert.equal(search.page(ranked.rows, -3, 4).start, 0);
assert.equal(search.page(ranked.rows, 99, 4).number, 3);
assert.deepEqual(search.page([], 99, 4), { number: 1, pages: 1, start: 0, items: [] });
assert.equal(route.entry("", "emojis.nai-hub.com"), "library");
assert.equal(route.entry("#/", "localhost"), "portal");
assert.equal(route.entry("#contribute", "localhost"), "contribute");
assert.equal(route.entry("#/hero/static", "localhost"), "library");
assert.equal(rankedRun("", { role: ["sidekick"], sub: ["gesture"] }).rows.length, 0);
const overfiltered = rankedRun("胜利", { role: ["sidekick"], media: ["animated"] });
assert.equal(overfiltered.rows.length, 0);
assert.equal(overfiltered.textMatches, rankedRun("胜利").rows.length);
assert.equal(overfiltered.relaxed.media, undefined);
const collection = search.catalog([
  role("one", "角色一", tags, {
    static: ["a", "b", "c", "d", "e"].map(id => ({ title: id, id, url: id }))
  })
], [], [
  { id: "first", title: "第一套", cover: "e", members: ["a", "b", "c", "d", "e"].map(id =>
    ({ id, group: id === "d" ? "不同组" : "相同组" })) },
  { id: "second", title: "第二套", cover: "c", members: [{ id: "c" }, { id: "b" }] }
]);
assert.deepEqual(search.browseRows(collection).map(row => row.item.id), ["a", "e", "b", "d", "c"]);
assert.deepEqual(search.browseRows(collection, rows => [...rows].reverse()).map(row => row.item.id),
  ["d", "c", "b", "a", "e"], "both ordinary rows and interleaved covers change order without repeats");
assert.deepEqual(collection.rows.map(row => row.item.id), ["a", "b", "c", "d", "e"]);
assert.deepEqual(search.browseRows(index), index.rows);
assert.equal(search.related(collection, collection.byId.get("b"), 1, "second")[0].item.id, "c");
assert.deepEqual(search.related(collection, collection.byId.get("c"), 4).map(row => row.item.id), ["b", "e", "a", "d"]);

{
  const sets = search.catalog([role("animal", "动物", tags, {
    static: ["兔子", "白兔", "太阳"].map(id => ({ id, title: id, url: id }))
  })], [], [
    { id: "member", title: "十二生肖", members: [{ id: "兔子" }, { id: "白兔" }] },
    { id: "intro", title: "月亮", description: "玉兔", members: [{ id: "太阳" }] },
    { id: "partial", title: "小兔", members: [{ id: "太阳" }] },
    { id: "exact", title: "兔！", members: [{ id: "太阳" }] }
  ]);
  const hits = search.searchSets(sets, "兔");
  assert.deepEqual(hits.map(set => set.id), ["exact", "partial", "intro", "member"]);
  assert.deepEqual(hits.at(-1).matchedRows.map(row => row.item.id), ["兔子", "白兔"]);
  assert.equal(search.searchSets(sets, "生肖")[0].id, "member");
  assert.equal(search.query(sets.rows, "生肖").rows.length, 0);
  assert.deepEqual(search.searchSets(sets, ""), [...sets.setById.values()]);
  assert.equal(search.searchSets(sets, "不存在").length, 0);
}

{
  const sets = search.catalog([role("frog", "奶蛙", tags, {
    static: ["晒衣服", "雨天", "兔子"].map(id => ({ id, title: id, url: id }))
  })], [], [
    { id: "dry", title: "晾衣日，顺便晒朵云", members: [{ id: "晒衣服" }] },
    { id: "stars", title: "十二星座", members: [{ id: "雨天" }] },
    { id: "animal", title: "十二生肖", members: [{ id: "兔子", terms: ["兔耳朵"] }] },
    { id: "direct", title: "晾衣服", members: [{ id: "雨天" }] }
  ]);
  const find = q => search.searchSets(sets, q);
  assert.deepEqual(find("晾衣服").map(s => s.id), ["direct", "dry"]);
  assert.equal(find("晾衣服")[1].approximate, true);
  assert.equal(find("晾衣服")[1].matchedRows.length, 0);
  assert.equal(find("晾衣晒云")[0].id, "dry");
  assert.equal(find("十二星坐")[0].id, "stars");
  assert.equal(find("十二肖生")[0].id, "animal");
  assert.equal(find("奶蛙兔耳朵")[0].matchedRows.length, 1);
  assert.equal(find("洗衣服").length, 0);
  assert.equal(find("星坐").length, 0);
  assert.equal(search.query(sets.rows, "十二星坐").rows.length, 0);
}

// 关联区分开呈现同套和跨套结果。宽泛分类和弱关联都不能独自触发推荐。
{
  const item = (id, title, info) => ({ id, title, url: id, info });
  const sample = search.catalog([role("one", "飞行员", tags, { static: [
    item("a", "起飞", { keywords: ["放风筝"] }),
    item("b", "同组", { keywords: ["放风筝"] }),
    item("c", "公园", { keywords: ["放风筝"] }),
    item("d", "公园", { keywords: ["放风筝"] }),
    item("e", "野餐", { related: ["放风筝"] }),
    item("f", "休息", { scene: ["park"] }),
    item("g", "散步", { scene: ["park"] }),
    item("h", "游船", { keywords: ["公园"] }),
    item("i", "划船", { keywords: ["湖水", "划桨", "放风筝"] })
  ] })], [{ id: "scene", values: [{ id: "park", zh: "公园" }] }],
  [{ id: "group", title: "初夏", members: [{ id: "a" }, { id: "b" }] }]);
  const find = id => search.similar(sample, sample.byId.get(id)).map(hit => [hit.row.item.id, hit.reason]);
  assert.deepEqual(find("a"), [["c", "放风筝"]]);
  assert.deepEqual(find("e"), []);
  assert.deepEqual(find("f"), []);
  assert.deepEqual(find("h"), []);
  assert.deepEqual(find("i"), []);
  assert.deepEqual(search.related(sample, sample.byId.get("a"), 3).map(row => row.item.id), ["b"]);
}

// Changing the wording of a request must not erase a known subject. Use unrelated
// fixture names here so this cannot be satisfied by special cases for the live catalog.
{
  const sample = search.catalog([role("pilot", "飞行员", tags, {
    static: [
      { id: "station", title: "候车厅小憩", info: { keywords: ["等火车"], related: ["打盹"] } },
      { id: "book", title: "看书", info: { keywords: ["翻书"] } },
      { id: "coat", title: "换衣服", info: { keywords: ["衣服"] } }
    ],
    animated: [
      { id: "both", title: "读到最后一页", info: { keywords: ["等火车", "翻书"] } }
    ]
  })], [], [
    { id: "train", title: "站台与车厢", members: [{ id: "station" }, { id: "both" }] },
    { id: "pages", title: "纸上的故事", members: [{ id: "book" }] }
  ]);
  const ids = rows => rows.map(row => row.item.id);
  const pictures = q => ids(search.query(sample.rows, q).rows);
  const topics = q => search.searchSets(sample, q).map(set => set.id);
  for (const term of ["等火车", "翻书", "打盹", "站台与车厢", "车厢", "纸上的故事", "看书"]) {
    for (const q of [term + "的场景", "请帮我找一张" + term, "有没有" + term + "的表情包？",
      "求" + term + "的表情包", "你有没有" + term + "的表情呀", "谁能给我发张" + term + "的图片",
      "发我一张" + term + "吧", "想看看" + term + "的样子", term + "的表情.jpg"]) {
      assert.deepEqual(pictures(q), pictures(term), q);
      assert.deepEqual(topics(q), topics(term), q);
    }
  }
  for (const q of ["等火车翻书", "飞行员在等火车的时候翻书", "翻书 等火车"]) {
    const result = pictures(q);
    assert.equal(result[0], "both");
    assert.deepEqual(new Set(result), new Set(["both", "book", "station"]));
    assert.deepEqual(new Set(topics(q)), new Set(["train", "pages"]));
  }
  assert.deepEqual(ids(search.query(sample.rows, "等火车的场景", { media: ["animated"] }).rows), ["both"]);
  assert.deepEqual(ids(search.query(sample.rows.slice(0, 1), "等火车的场景").rows), ["station"]);
  assert.equal(search.query(sample.rows, "关于打盹的表情包").directCount, 0);
  assert.deepEqual(pictures("不想等火车"), []);
  assert.deepEqual(pictures("别给我看翻书"), []);
  assert.deepEqual(topics("不要等火车"), []);
  assert.deepEqual(pictures("洗衣服"), []);
  assert.deepEqual(pictures("飞行员在洗衣服"), []);
  assert.deepEqual(pictures("毫无关联的搜索内容"), []);
}

{
  const index = search.catalog([role("guide", "向导", tags, { static: [
    { id: "snack", title: "吃一口", info: { keywords: ["海滨图书馆", "野餐"] } },
    { id: "meal", title: "吃午餐", info: { keywords: ["野餐"] } },
    { id: "bag", title: "忘记带东西" }
  ] })], [], [
    { id: "books", title: "图书馆，今天开门了", members: [{ id: "bag" }] },
    { id: "fair", title: "图书展览会", description: "出门野餐", members: [{ id: "snack" }, { id: "bag" }] },
    { id: "lunch", title: "午休", members: [{ id: "meal" }, { id: "snack" }] }
  ]);
  const pics = q => search.query(index.rows, q).rows.map(row => row.item.id);
  const sets = q => search.searchSets(index, q).map(set => set.id);
  for (const q of ["图书馆，今天开门了", "图书馆今天开门了", "求图书馆今天开门了的表情包"]) {
    assert.deepEqual(pics(q), ["bag"]);
    assert.equal(sets(q)[0], "books");
  }
  assert.deepEqual(sets("图书展"), ["fair"]);
  assert.deepEqual(sets("图书管"), ["books"]);
  assert.equal(search.searchSets(index, "图书管")[0].approximate, true);
  assert.equal(sets("野餐")[0], "lunch");
  assert.deepEqual(pics("向导吃东西"), ["snack", "meal"]);
  assert.deepEqual(pics("你有没有吃的表情呀"), pics("吃"));
  assert.equal(pics("海滨图书管")[0], "snack");
  assert.equal(search.query(index.rows, "海滨图书管").directCount, 0);
  assert.deepEqual(pics("海滨不书馆"), []);
}

// Exercise the actual input listeners and delayed search, without a network or a real timer.
{
  const vm = require("node:vm");
  const fs = require("node:fs");
  const elements = new Map();
  const get = id => {
    if (!elements.has(id)) elements.set(id, Object.assign(new EventTarget(), {
      classList: { toggle() {} },
      querySelectorAll: () => [],
      showModal() { this.open = true; },
      close() { this.open = false; }
    }));
    return elements.get(id);
  };
  const location = { hash: "#library", get href() { return this.hash; } };
  const history = {
    state: null,
    replaceState(state, title, hash) { this.state = state; location.hash = hash; },
    pushState(state, title, hash) { this.replaceState(state, title, hash); }
  };
  const timers = new Set();
  const flush = () => {
    for (const fn of [...timers]) { timers.delete(fn); fn(); }
  };
  const window = Object.assign(new EventTarget(), {
    scrollTo({ top }) { this.scrollY = top; },
    MemeSearch: search, LibraryRoute: route, matchMedia: () => new EventTarget()
  });
  const document = { getElementById: get, querySelectorAll: () => [] };
  vm.runInNewContext(fs.readFileSync("assets/js/library.js", "utf8"), {
    window, location, history, document,
    setTimeout(fn) { timers.add(fn); return fn; },
    clearTimeout(fn) { timers.delete(fn); }
  });
  let seed = 123456789;
  const random = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const sourceSets = Array.from({ length: 20 }, (_, i) => ({ id: "set-" + i }));
  const shuffled = window.NaiLibrary.shuffle(sourceSets, random);
  assert.equal(shuffled.length, sourceSets.length);
  assert.equal(new Set(shuffled.map(set => set.id)).size, sourceSets.length);
  assert.notDeepEqual(shuffled.map(set => set.id), sourceSets.map(set => set.id));
  assert.deepEqual(sourceSets.map(set => set.id), Array.from({ length: 20 }, (_, i) => "set-" + i));
  const stream = window.NaiLibrary.createSetStream(sourceSets, random);
  const drawn = Array.from({ length: 200 }, () => stream());
  assert.ok(drawn.every(set => sourceSets.includes(set)));
  assert.ok(drawn.every((set, i) => i === 0 || set !== drawn[i - 1]), "the stream should avoid immediate repeats");
  assert.ok(new Set(drawn).size > 12, "the stream should keep exploring different sets without round boundaries");

  const shelfCards = [];
  const createCard = set => {
    const card = {
      set,
      offsetLeft: shelfCards.length * 200,
      offsetWidth: 200,
      dataset: {},
      style: { setProperty() {}, removeProperty() {} },
      remove() {
        shelfCards.splice(shelfCards.indexOf(card), 1);
        shelfCards.forEach((item, i) => { item.offsetLeft = i * 200; });
      }
    };
    shelfCards.push(card);
    return card;
  };
  const shelf = Object.assign(new EventTarget(), {
    dataset: {}, clientWidth: 600, scrollLeft: 0,
    append() {}
  });
  Object.defineProperty(shelf, "scrollWidth", { get() { return shelfCards.length * 200; } });
  const shelfDocument = Object.assign(new EventTarget(), { hidden: false });
  let frameCallback;
  let layoutReads = 0;
  window.getComputedStyle = () => {
    layoutReads += 1;
    return { width: "200px", columnGap: "0px" };
  };
  const shelfScroller = window.NaiLibrary.createShelfScroller(shelf, {
    document: shelfDocument,
    matchMedia: () => Object.assign(new EventTarget(), { matches: false }),
    requestAnimationFrame(fn) { frameCallback = fn; return 1; },
    cancelAnimationFrame() { frameCallback = null; },
    sets: sourceSets,
    random,
    createCard
  });
  assert.equal(shelf.dataset.autoScroll, "running");
  assert.ok(shelfCards.length >= 6, "the shelf should fill beyond the visible viewport");
  const initialLayoutReads = layoutReads;
  const horizontalWheel = new Event("wheel", { cancelable: true });
  horizontalWheel.deltaX = 120;
  horizontalWheel.deltaY = 0;
  shelf.dispatchEvent(horizontalWheel);
  assert.equal(horizontalWheel.defaultPrevented, true, "standard motion must block manual horizontal scrolling");
  assert.equal(shelf.dataset.autoScroll, "running", "blocking manual scroll must not pause the automatic stream");
  shelf.dispatchEvent(new Event("pointerenter"));
  assert.equal(shelf.dataset.autoScroll, "paused", "hovering must hold cards still for clicking");
  shelf.dispatchEvent(new Event("pointerleave"));
  assert.equal(shelf.dataset.autoScroll, "running", "leaving the shelf must resume the stream");
  let at = 0;
  for (let i = 0; i < 300; i += 1) {
    at += 500;
    frameCallback(at);
  }
  assert.ok(shelfCards.length >= 6 && shelfCards.length <= 12, "off-screen cards should be recycled to bound DOM growth");
  assert.equal(layoutReads, initialLayoutReads, "streaming frames must not force synchronous layout reads");
  shelfScroller.setEnabled(false);
  assert.equal(shelf.dataset.autoScroll, "disabled");
  shelfScroller.destroy();
  const libraryCss = fs.readFileSync("assets/css/library.css", "utf8");
  assert.match(libraryCss, /#frontShelf\s*\{[^}]*display:\s*flex/s);
  assert.match(libraryCss, /#frontShelf\s*\{[^}]*overflow-x:\s*hidden/s);
  assert.match(libraryCss, /#frontShelf\s*\{[^}]*scrollbar-width:\s*none/s);
  assert.match(libraryCss, /--shelf-tilt/);
  const library = window.NaiLibrary.create({ index, renderCards() {}, esc: String, preferredSize: 16 });
  const displayed = () => library.rows().map(row => row.item.url);
  history.state = { browseSeed: 123, pageSize: 4 };
  library.restore("#library?size=4");
  const firstVisit = displayed();
  assert.equal(new Set(firstVisit).size, index.rows.length);
  history.state = { browseSeed: 456, pageSize: 4 };
  library.restore("#library?size=4");
  assert.notDeepEqual(displayed(), firstVisit);
  history.state = { browseSeed: 123, pageSize: 4 };
  library.restore("#library?size=4&page=2");
  assert.deepEqual(displayed(), firstVisit, "page changes restore the same shuffled order");
  library.restore("#library?q=奶茄");
  assert.match(document.title, /奶茄/);
  assert.equal(get("randomBtn").hidden, true);
  assert.match(get("subTabs").innerHTML, /data-value="animated"[^>]* disabled/);
  assert.deepEqual(displayed(), ["b"]);
  library.restore("#library");
  assert.deepEqual(displayed(), firstVisit);
  location.hash = "#library";
  library.restore("#library?size=4&batches=2");
  assert.equal(get("moreMemes").hidden, true);
  library.restore("#library?size=4");
  assert.equal(get("moreMemes").hidden, false);
  assert.equal(get("moreMemes").textContent, "再看 2 张 ↓");
  library.restore(location.hash);
  const input = get("searchInput");
  window.scrollY = 900;
  input.dispatchEvent(new Event("compositionstart"));
  input.value = "nai";
  input.dispatchEvent(new Event("input"));
  flush();
  assert.equal(location.hash, "#library");
  assert.equal(library.rows().length, 6);
  assert.equal(window.scrollY, 900, "an unfinished IME query must not move the page");
  input.value = "奶茄";
  input.dispatchEvent(new Event("compositionend"));
  flush();
  assert.equal(library.rows()[0].item.url, "b");
  assert.equal(window.scrollY, 0, "new results must start in view");
  input.value = "奶海豚";
  input.dispatchEvent(new Event("input"));
  get("openFilters").onclick();
  flush();
  assert.equal(get("applyDraft").textContent, "查看 1 张表情");
  assert.equal(library.rows()[0].item.url, "f");
  assert.equal(history.state.drawer, true);
  assert.equal(parse(location.hash).query, "奶海豚");
  window.GhImg = { preview() {}, previewLegacy() {}, decorate() {} };
  history.state = null;
  location.hash = "#discover?kind=series";
  library.restore(location.hash);
  const field = get("discoverSearch");
  let submitted = 0;
  get("discoverMatches").focus = () => { submitted++; };
  get("discoverForm").scrollIntoView = () => {};
  const submit = () => get("discoverForm").onsubmit({ preventDefault() {} });
  field.dispatchEvent(new Event("compositionstart"));
  field.value = "tu";
  field.oninput({ isComposing: true });
  submit();
  assert.equal(submitted, 0);
  assert.equal(location.hash, "#discover?kind=series");
  field.value = "兔";
  field.dispatchEvent(new Event("compositionend"));
  assert.equal(parse(location.hash).query, "兔");
  submit();
  assert.equal(submitted, 1, "submitting a live result still takes focus to the matches");
  field.onkeydown({ key: "Escape", preventDefault() {} });
  assert.equal(location.hash, "#discover?kind=series");
  library.restore("#set/deleted");
  assert.match(get("discoverBody").innerHTML, /专题已失效/);
  index.setsUnavailable = true;
  library.restore("#discover?q=兔");
  assert.match(get("discoverBody").innerHTML, /重新加载专题/);
  assert.doesNotMatch(get("discoverBody").innerHTML, /没有找到/);
  assert.match(document.title, /兔.*专题/);
  delete index.setsUnavailable;

  const topicIndex = search.catalog([role("cat", "猫", tags, {
    static: ["a", "b"].map(id => ({ id, title: "猫" + id, url: id }))
  })], [], [
    { id: "spring", title: "春日画册", kind: "series", members: [{ id: "a" }] },
    { id: "autumn", title: "秋日画册", kind: "collection", members: [{ id: "b" }] }
  ]);
  const topics = window.NaiLibrary.create({ index: topicIndex, renderCards() {}, esc: String,
    preferredSize: 16, favorites: { hasSet: () => false } });
  get("matchedSets").childElementCount = 1;
  topics.restore("#library?q=画册");
  assert.equal(get("openFilters").hidden, true);
  assert.match(get("matchedSets").innerHTML, /春日画册/);
  assert.match(get("matchedSets").innerHTML, /秋日画册/);
  assert.equal(get("matchedSets").innerHTML.match(/class="set-cover"/g).length, 2);
  topics.restore("#library?q=猫");
  assert.equal(get("openFilters").hidden, false);
  assert.match(get("matchedSets").innerHTML, /全部 2 套/);
  topics.restore("#discover");
  assert.match(get("discoverBody").innerHTML, /id="discoverSeries">系列<\/h2>/);
  assert.match(get("discoverBody").innerHTML, /id="discoverCollections">精选特辑<\/h2>/);
}
console.log("library and routes passed");
