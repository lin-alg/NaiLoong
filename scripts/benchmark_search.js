#!/usr/bin/env node
"use strict";

// Synthetic, deterministic search benchmark. Run from the repository root:
//   node scripts/benchmark_search.js
//   node --expose-gc scripts/benchmark_search.js --counts 10000,30000 --runs 7
// No synthetic records are written to data/ or loaded by the public site.

const { performance } = require("node:perf_hooks");
const path = require("node:path");
require(path.join(__dirname, "..", "assets", "js", "search.js"));

const MemeSearch = globalThis.MemeSearch;
const args = new Map();
for (let index = 2; index < process.argv.length; index += 1) {
  const [key, value] = process.argv[index].split("=", 2);
  if (key.startsWith("--")) args.set(key.slice(2), value || process.argv[++index]);
}
const counts = (args.get("counts") || "10000,30000").split(",").map(Number);
const runs = Math.max(3, Math.min(31, Number(args.get("runs") || 7)));
const warmups = 2;
const pageSize = 16;
const dimensions = ["form", "reaction", "topic", "scene"];
const terms = {
  form: ["animal", "produce", "object", "person"],
  reaction: ["speechless", "confused", "happy", "angry", "thinking", "curious"],
  topic: ["holiday", "education", "food", "travel", "art"],
  scene: ["daily", "chat", "school", "outside", "home"]
};
const words = ["动物", "蔬果", "礼盒", "疑惑", "开心", "生气", "节日", "美食", "学校", "日常", "问号", "探头", "艺术", "出行", "聊天"];
const roleSpecs = [
  { id: "naiwa", name: "奶蛙", share: 0.92 },
  { id: "naidan", name: "奶蛋", share: 0.004 },
  { id: "nai-emblem", name: "奶校徽", share: 0.012 },
  { id: "others", name: "其他", share: 0.064 }
];

function median(sorted) {
  return sorted[Math.floor(sorted.length / 2)];
}

function percentile(sorted, fraction) {
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1)];
}

function summary(samples) {
  const ordered = [...samples].sort((a, b) => a - b);
  return {
    median_ms: +median(ordered).toFixed(3),
    p95_ms: +percentile(ordered, 0.95).toFixed(3),
    max_ms: +ordered[ordered.length - 1].toFixed(3)
  };
}

function makeSets(ids) {
  const result = [];
  const setCount = Math.max(4, Math.ceil(ids.length / 500));
  const membersPerSet = Math.min(ids.length, Math.max(40, Math.ceil(ids.length / setCount)));
  for (let setIndex = 0; setIndex < setCount; setIndex += 1) {
    const start = (setIndex * membersPerSet) % ids.length;
    const members = [];
    for (let offset = 0; offset < membersPerSet; offset += 1) {
      members.push({ id: ids[(start + offset) % ids.length], group: offset % 2 ? "兔" : "猪", terms: ["生肖"] });
    }
    result.push({
      id: "series-" + setIndex, kind: setIndex % 3 ? "collection" : "series",
      title: setIndex % 3 ? "日常精选系列" : "生肖合集", members
    });
  }
  return result;
}

function buildDataset(count) {
  const roleRecords = roleSpecs.map(spec => ({ spec, subs: new Map(), items: [] }));
  const tagNames = Object.fromEntries(dimensions.map((dimension, dimensionIndex) => [
    dimension, Object.fromEntries(Array.from({ length: 6 }, (_, index) => [String(index), words[(dimensionIndex * 3 + index) % words.length]]))
  ]));
  const dimensionNames = Object.fromEntries(dimensions.map((dimension, index) => [dimension, { zh: ["造型", "反应", "主题", "场景"][index] }]));
  const tagsByRole = roleSpecs.map((_, roleIndex) => {
    if (roleIndex === 0) return tagNames;
    return Object.fromEntries(dimensions.map((dimension, dimensionIndex) => [
      dimension, Object.fromEntries(Object.entries(tagNames[dimension]).map(([id, value]) => [id, value + (roleIndex === 1 ? "·蛋" : roleIndex === 2 ? "·徽" : "·其他")]))
    ]));
  });
  roleRecords.forEach(({ spec, subs }) => {
    const categories = ["static", "animated"].map((id, index) => ({ id, name: index ? "动图" : "静态图", media: id }));
    const tagIndex = MemeSearch.buildTagIndex(tagsByRole[roleSpecs.indexOf(spec)], dimensionNames);
    for (const category of categories) subs.set(category.id, { meta: category, items: [] });
    spec.meta = {
      id: spec.id, name: spec.name, subcategories: categories
    };
    spec.tagIndex = tagIndex;
  });

  const roleCounts = roleSpecs.map((role, index) =>
    index === roleSpecs.length - 1
      ? count - roleSpecs.slice(0, index).reduce((sum, prior) => sum + Math.round(count * prior.share), 0)
      : Math.round(count * role.share)
  );
  const roleEnds = roleCounts.map((_, index) => roleCounts.slice(0, index + 1).reduce((sum, value) => sum + value, 0));
  for (let index = 0; index < count; index += 1) {
    let roleIndex = roleEnds.findIndex(end => index < end);
    if (roleIndex < 0) roleIndex = roleSpecs.length - 1;
    const role = roleRecords[roleIndex];
    const animated = index % 13 === 0;
    const form = index % 4;
    const reaction = index % 6;
    const topic = index % 5;
    const scene = index % 5;
    const shortWord = words[index % words.length];
    const title = index % 17 === 0
      ? "奶蛙赶地铁跳舞"
      : `${role.spec.name}在${shortWord}场景里的第${index % 997}种表情`;
    const id = "m-" + index.toString(16).padStart(24, "0");
    const item = {
      id, title, url: `synthetic/${String(index).padStart(6, "0")}.${animated ? "gif" : "jpg"}`,
      tags: [form, reaction, topic, scene],
      info: {
        aliases: index % 11 === 0 ? ["同名奶蛙"] : [],
        keywords: [shortWord, words[(index + 3) % words.length]],
        form: [terms.form[form]], reaction: [terms.reaction[reaction]],
        topic: [terms.topic[topic]], scene: [terms.scene[scene]],
        caption: index % 7 === 0 ? `${shortWord}；奶蛙在${words[(index + 5) % words.length]}中` : undefined,
        description: index % 19 === 0 ? `补充描述 ${index % 233}` : undefined
      }
    };
    role.subs.get(animated ? "animated" : "static").items.push(item);
    role.items.push(item);
  }

  const ids = roleRecords.flatMap(role => role.items.map(item => item.id));
  const setsForRun = makeSets(ids);
  const chars = roleRecords.map(({ spec, subs }) => ({ meta: spec.meta, tagIndex: spec.tagIndex, subs }));
  return { chars, setsForRun, roleCounts };
}

function queryCases() {
  return Array.from({ length: 30 }, (_, index) => {
    const word = words[index % words.length];
    const role = roleSpecs[index % roleSpecs.length].id;
    const form = terms.form[index % terms.form.length];
    const reaction = terms.reaction[index % terms.reaction.length];
    const filters = {};
    if (index % 3 !== 0) filters.role = [role];
    if (index % 2 === 0) filters.media = [index % 4 === 0 ? "animated" : "static"];
    if (index % 4 !== 0) filters.form = index % 5 === 0 ? [form, terms.form[(index + 1) % terms.form.length]] : [form];
    if (index % 5 !== 0) filters.reaction = [reaction];
    if (index % 6 === 0) filters.topic = [terms.topic[index % terms.topic.length]];
    if (index % 7 === 0) filters.scene = [terms.scene[index % terms.scene.length]];
    if (index % 8 === 0 && filters.role?.[0] === "naiwa") filters["tag:form"] = [String(index % 4), String((index + 1) % 4)];
    const queries = [
      word, "奶蛙 " + word, "问号", "生肖 兔", "奶蛙赶地铁跳舞", "动物 节日", "日常 表情", "疑惑 聊天",
      "学校 动图", "美食", "猪 生肖", "兔 生肖", "同名奶蛙", "礼盒 节日", "开心 聊天", "生气", "探头",
      "艺术 奶蛙", "出行 场景", "静态图 动物", "animated happy", "caption", "caption 问号", "场景 猫",
      "outside", "holiday", "奶校徽", "第17种", "兔 造型", "猫 兔"
    ];
    return { label: `Q${String(index + 1).padStart(2, "0")}`, text: queries[index], filters };
  });
}

function benchmark(count) {
  if (global.gc) global.gc();
  const heapBefore = process.memoryUsage().heapUsed;
  const dataStart = performance.now();
  const { chars, setsForRun, roleCounts } = buildDataset(count);
  const dataMs = performance.now() - dataStart;
  const heapAfterSynthetic = process.memoryUsage().heapUsed;
  const indexStart = performance.now();
  const index = MemeSearch.catalog(chars, dimensions.map(id => ({
    id, values: terms[id].map((slug, position) => ({ id: slug, zh: words[(position + dimensions.indexOf(id) * 3) % words.length], en: slug }))
  })), setsForRun);
  const indexMs = performance.now() - indexStart;
  if (index.rows.length !== count || index.byId.size !== count) throw new Error("Incomplete search index");
  const heapAfterIndex = process.memoryUsage().heapUsed;
  const cases = queryCases();
  const timings = [];
  const queryResults = [];
  for (const testCase of cases) {
    for (let run = -warmups; run < runs; run += 1) {
      const start = performance.now();
      const result = MemeSearch.query(index.rows, testCase.text, testCase.filters);
      const page = MemeSearch.page(result.rows, 1, pageSize);
      if (page.items.length !== Math.min(result.rows.length, pageSize)) throw new Error("Invalid first page");
      const elapsed = performance.now() - start;
      if (run >= 0) timings.push(elapsed);
      if (run === runs - 1) queryResults.push({ label: testCase.label, text: testCase.text, matches: result.rows.length, facetBuckets: Object.keys(result.counts).length });
    }
  }
  const heapAfter = process.memoryUsage().heapUsed;
  return {
    records: count,
    role_counts: Object.fromEntries(roleSpecs.map((role, index) => [role.id, roleCounts[index]])),
    media_ratio_animated: "1/13",
    repeated_title_interval: 17,
    varied_text_lengths: true,
    multisets: setsForRun.length,
    mean_set_size: Math.round(setsForRun.reduce((sum, set) => sum + set.members.length, 0) / setsForRun.length),
    data_build_ms: +dataMs.toFixed(3),
    index_prepare_ms: +indexMs.toFixed(3),
    heap_delta_synthetic_mb: +((heapAfterSynthetic - heapBefore) / 1024 / 1024).toFixed(2),
    heap_delta_index_mb: +((heapAfterIndex - heapAfterSynthetic) / 1024 / 1024).toFixed(2),
    heap_after_run_mb: +(heapAfter / 1024 / 1024).toFixed(2),
    query_runs: cases.length * runs,
    query_plus_counts_and_page: summary(timings),
    query_results: queryResults
  };
}

if (!MemeSearch) throw new Error("assets/js/search.js did not expose MemeSearch");
for (const count of counts) {
  if (!Number.isSafeInteger(count) || count < 1 || count > 100000) throw new Error(`Invalid record count: ${count}`);
}
const report = {
  benchmark: "MemeSearch.catalog/query/page synthetic CPU+memory benchmark",
  date: new Date().toISOString(),
  node: process.version,
  platform: `${process.platform}/${process.arch}`,
  warmups_per_query: warmups,
  measured_runs_per_query: runs,
  page_size: pageSize,
  query_count: queryCases().length,
  results: counts.map(benchmark)
};
process.stdout.write(JSON.stringify(report, null, 2) + "\n");
