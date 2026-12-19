(function (global) {
  "use strict";

  function buildTagIndex(tagsJson, dimensionNames) {
    const cats = [];
    const flat = [];
    const byFlat = new Map();
    const source = tagsJson && typeof tagsJson === "object" ? tagsJson : {};
    const names = dimensionNames && typeof dimensionNames === "object" ? dimensionNames : {};

    Object.keys(source).forEach((catKey) => {
      const values = source[catKey] || {};
      const localizedName = names[catKey] && names[catKey].zh;
      const cat = {
        key: catKey,
        label: typeof localizedName === "string" && localizedName ? localizedName : catKey,
        start: flat.length,
        items: []
      };
      Object.keys(values)
        .sort((a, b) => Number(a) - Number(b))
        .forEach((localKey) => {
          const rec = {
            flat: flat.length,
            cat: catKey,
            local: Number(localKey),
            label: String(values[localKey])
          };
          cat.items.push(rec);
          flat.push(rec);
          byFlat.set(rec.flat, rec);
        });
      cats.push(cat);
    });

    return { cats, flat, byFlat, size: flat.length };
  }

  function findRecord(tagIndex, catKey, value) {
    const cat = tagIndex.cats.find((c) => c.key === catKey);
    if (!cat) return null;
    if (typeof value === "string") {
      return cat.items.find((item) => item.label === value) || null;
    }
    const local = Number(value);
    return cat.items.find((item) => item.local === local) || null;
  }

  function resolveRawTags(raw, tagIndex) {
    const out = new Set();
    if (raw === null || raw === undefined) return out;

    const takePair = (catKey, value) => {
      if (value === null || value === undefined) return;
      const rec = findRecord(tagIndex, catKey, value);
      if (rec) out.add(rec.flat);
    };

    if (Array.isArray(raw)) {
      tagIndex.cats.forEach((cat, dimensionIndex) => {
        const local = raw[dimensionIndex];
        if (local === null || !Number.isInteger(local)) return;
        const rec = cat.items.find((item) => item.local === local);
        if (rec) out.add(rec.flat);
      });
    } else if (typeof raw === "object") {
      Object.keys(raw).forEach((catKey) => takePair(catKey, raw[catKey]));
    }

    return out;
  }

  function labelsOf(indexes, tagIndex) {
    return Array.from(indexes)
      .map((i) => tagIndex.byFlat.get(i))
      .filter(Boolean)
      .sort((a, b) => a.flat - b.flat)
      .map((rec) => rec.label);
  }

  function normalize(text) {
    return String(text || "").normalize("NFKC").toLowerCase().trim().replace(/\s+/g, " ");
  }

  function tokenize(text) {
    return [...new Set(normalize(text).split(/[\s,、]+/).filter(Boolean))];
  }

  function indexedItem(item, tagIndex) {
    const tags = resolveRawTags(item.tags, tagIndex);
    return { item, tags, labels: labelsOf(tags, tagIndex), tagIndex };
  }

  function buildList(items, tagIndex) {
    return items.map(item => {
      const row = indexedItem(item, tagIndex);
      row.hay = normalize([item.title, ...row.labels].join(" "));
      return row;
    });
  }

  function search(rows, text, selected = new Map()) {
    const tokens = tokenize(text);
    return rows.filter(row => {
      for (const indexes of selected.values()) {
        if (indexes.size && ![...indexes].some(i => row.tags.has(i))) return false;
      }
      return tokens.every(token => row.hay.includes(token));
    }).map(row => row.item);
  }

  function matchedCount(rows, text) {
    return search(rows, text).length;
  }

  function mediaOf(sub) {
    return sub.media || (["static", "animated"].includes(sub.id) ? sub.id : "unknown");
  }

  function interleave(groups) {
    const rows = [];
    let active = groups;
    for (let i = 0; active.length; i++) {
      active = active.filter(group => group.length > i);
      for (const group of active) rows.push(group[i]);
    }
    return rows;
  }

  function catalog(chars, dimensions = [], sets = [], minCount = 0) {
    const roles = new Map(chars.map(char => [char.meta.id, char]));
    const byId = new Map();
    const terms = new Map(dimensions.map(dim => [dim.id, new Map(dim.values.map(v => [v.id, v]))]));
    const rows = interleave(chars.map(({ meta, tagIndex, subs }, position) =>
      interleave(Array.from(position % 2 ? [...subs.values()].reverse() : subs.values(), sub =>
        sub.items.map(item => {
          const row = indexedItem(item, tagIndex);
          const { tags, labels } = row;
          const info = item.info || {};
          const media = mediaOf(sub.meta);
          const facets = { role: [meta.id, ...(info.alsoRoles || [])], media: [media], sub: [sub.meta.id] };
          for (const id of tags) {
            const rec = tagIndex.byFlat.get(id);
            facets["tag:" + rec.cat] = [String(rec.local)];
          }
          const concepts = [];
          for (const [key, values] of terms) {
            if (!info[key]) continue;
            facets[key] = info[key];
            for (const slug of info[key]) {
              const value = values.get(slug);
              if (value) concepts.push(value.zh, value.en, ...(value.synonyms || []));
            }
          }
          const roleNames = facets.role.map(id => roles.get(id)?.meta.name).filter(Boolean);
          const fields = [
            [item.title], info.aliases || [], [item.title, info.caption], info.keywords || [],
            [...labels, ...concepts], [...roleNames, sub.meta.name],
            [info.description]
          ].map(values => values.filter(Boolean).map(normalize));
          // 连写只接受完整的角色名和已登记的叫法，不任意拆分汉字。
          if (fields[1].length || fields[3].length) {
            const names = fields[1].concat(fields[3]);
            row.compound = roleNames.flatMap(role => names.map(name => normalize(role) + name));
          }
          Object.assign(row, { charMeta: meta, subId: sub.meta.id, media, facets, fields, sets: [] });
          if (item.id) byId.set(item.id, row);
          return row;
        })
      ))
    ));
    const setById = new Map();
    for (const set of sets) {
      const members = [];
      for (const member of set.members) {
        const row = byId.get(member.id);
        if (!row) continue;
        members.push(row);
        row.sets.push(set.id);
        row.fields[5].push(...[set.title, member.group, ...(member.terms || [])].filter(Boolean).map(normalize));
        if (member.group) row.facets["group:" + set.id] = [member.group];
      }
      if (members.length) setById.set(set.id, { ...set, rows: members });
    }
    for (const row of rows) row.hay = row.fields.map(values => values.join(" ")).join(" ");
    return { rows, byId, roles, dimensions, terms, setById, minCount };
  }

  function facetValues(index, dimension, counts, selected = [], scoped = false) {
    const active = new Set(selected);
    const minimum = scoped ? 1 : Number(index.minCount) || 0;
    return dimension.values.filter(value =>
      active.has(value.id) || (counts[dimension.id]?.get(value.id) || 0) >= minimum
    );
  }

  // 给无条件浏览穿插各套作品的封面，始终只展示一次，搜索与系列顺序独立。
  function browseRows(index, reorder = rows => rows) {
    const covers = new Set();
    for (const set of index.setById.values()) {
      const cover = index.byId.get(set.cover);
      if (cover && set.rows.includes(cover)) covers.add(cover);
    }
    const source = reorder(index.rows);
    if (!covers.size) return source;
    const sequence = reorder([...covers]);
    const rows = [];
    let next = 0;
    for (const row of source) {
      if (covers.has(row)) continue;
      rows.push(row);
      if (next < sequence.length && rows.length % 3 === 1) rows.push(sequence[next++]);
    }
    return rows.concat(sequence.slice(next));
  }

  function rank(row, tokens, phrase) {
    if (row.fields[0][0] === phrase) return 0;
    let worst = 0;
    let sum = 0;
    for (const token of tokens) {
      const level = row.hay.includes(token)
        ? row.fields.findIndex((values, i) => i < 2 ? values.includes(token) : values.some(value => value.includes(token)))
        : row.compound?.includes(token) ? row.fields.length : -1;
      if (level < 0) return -1;
      worst = Math.max(worst, level);
      sum += level;
    }
    return 1 + worst * (tokens.length * row.fields.length + 1) + sum;
  }

  // 只差一个维度的记录仍计入该维度，便于在空结果时放宽条件。
  function query(source, text, filters = {}) {
    const phrase = normalize(text);
    const tokens = tokenize(phrase);
    const selected = Object.entries(filters).filter(([, values]) => values.length);
    const counts = Object.create(null);
    const relaxed = Object.create(null);
    let textMatches = 0;
    const rows = [];
    const scores = new Map();
    for (const row of source) {
      const score = tokens.length ? rank(row, tokens, phrase) : 0;
      if (score < 0) continue;
      textMatches++;
      let missed = "";
      for (const [key, values] of selected) {
        if (row.facets[key]?.some(value => values.includes(value)) &&
            (!(key.startsWith("tag:") || key === "sub") || row.charMeta.id === filters.role?.[0])) continue;
        if (missed) { missed = "*"; break; }
        missed = key;
      }
      if (missed === "*") continue;
      if (!missed) {
        rows.push(row);
        if (tokens.length) scores.set(row, score);
      } else {
        relaxed[missed] = (relaxed[missed] || 0) + 1;
      }
      for (const key in row.facets) {
        if (missed && key !== missed) continue;
        if ((key.startsWith("tag:") || key === "sub") && row.charMeta.id !== filters.role?.[0]) continue;
        const bucket = counts[key] || (counts[key] = new Map());
        for (const value of row.facets[key]) bucket.set(value, (bucket.get(value) || 0) + 1);
      }
    }
    if (tokens.length) rows.sort((a, b) => scores.get(a) - scores.get(b));
    return { rows, counts, relaxed, textMatches };
  }

  function page(rows, requested, size) {
    const pages = Math.max(1, Math.ceil(rows.length / size));
    const number = Math.max(1, Math.min(requested, pages));
    const start = (number - 1) * size;
    return { number, pages, start, items: rows.slice(start, start + size) };
  }

  // 先找同组里离当前成员最近的作品，再补同套的其他款式。跨合集去重。
  function related(index, row, limit) {
    const found = new Set();
    for (const sameGroup of [true, false]) {
      for (const id of row.sets) {
        const members = index.setById.get(id).rows;
        const position = members.indexOf(row);
        const key = "group:" + id;
        const group = row.facets[key]?.[0];
        for (let d = 1; d < members.length; d++) {
          for (const other of [members[position + d], members[position - d]]) {
            if (!other || (other.facets[key]?.[0] === group) !== sameGroup) continue;
            found.add(other);
            if (found.size === limit) return [...found];
          }
        }
      }
    }
    return [...found];
  }

  global.MemeSearch = {
    buildTagIndex,
    resolveRawTags,
    labelsOf,
    buildList,
    search,
    tokenize,
    matchedCount,
    catalog, query, page, mediaOf, related, browseRows, facetValues
  };
})(typeof window !== "undefined" ? window : globalThis);
