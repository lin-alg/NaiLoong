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
            filterOnly: dimensionNames?.[catKey]?.filterOnly === true,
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
          const { tags } = row;
          const info = item.info || {};
          const media = mediaOf(sub.meta);
          const facets = { role: [meta.id, ...(info.alsoRoles || [])], media: [media], sub: [sub.meta.id] };
          const textLabels = [];
          for (const id of tags) {
            const rec = tagIndex.byFlat.get(id);
            facets["tag:" + rec.cat] = [String(rec.local)];
            if (!rec.filterOnly) textLabels.push(rec.label);
          }
          const concepts = [];
          const relatedTerms = [...(info.related || [])];
          for (const [key, values] of terms) {
            if (!info[key]) continue;
            facets[key] = info[key];
            for (const slug of info[key]) {
              const value = values.get(slug);
              if (value) {
                concepts.push(value.zh, value.en, ...(value.synonyms || []));
                relatedTerms.push(...(value.related || []));
              }
            }
          }
          const roleNames = facets.role.map(id => roles.get(id)?.meta.name).filter(Boolean);
          // 标题原样展示，单独署名不参与内容检索。
          const title = item.title.split(/\s*[-—]{2,}\s*by\s*[:：]/i, 1)[0];
          const fields = [
            [title], info.aliases || [], [info.caption], info.keywords || [],
            concepts, [...roleNames, sub.meta.name], [], relatedTerms, textLabels, [info.description]
          ].map(values => values.filter(Boolean).map(normalize));
          // 连写只接受完整的角色名和已登记的叫法，不任意拆分汉字。
          if (fields[1].length || fields[3].length) {
            const names = fields[1].concat(fields[3]);
            row.compound = roleNames.flatMap(role => names.map(name => normalize(role) + name));
          }
          Object.assign(row, { charMeta: meta, roleName: normalize(meta.name), subId: sub.meta.id, media, facets, fields, sets: [] });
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
        const terms = [member.group, ...(member.terms || [])].filter(Boolean).map(normalize);
        row.fields[6].push(normalize(set.title), ...terms);
        if (terms.length) row.memberTerms = (row.memberTerms || []).concat(terms);
        if (member.terms?.length) {
          row.compound ||= [];
          for (const role of row.facets.role) {
            const name = roles.get(role)?.meta.name;
            if (name) row.compound.push(...member.terms.map(term => normalize(name + term)));
          }
        }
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

  // 较短的英文词必须独立，例如 OK 不应截自 heartbroken。
  function contains(value, token, keywords) {
    const latin = /^[a-z0-9]+$/.test(token);
    for (let at = value.indexOf(token); at >= 0; at = value.indexOf(token, at + 1)) {
      const end = at + token.length;
      if (latin && (/[a-z0-9]/.test(value[at - 1] || "") || /[a-z0-9]/.test(value[end] || ""))) continue;
      // 不能把前缀和另一个完整物件词的开头拼成新名称。
      if (keywords?.some(word => {
        const start = value.indexOf(word, at + 1);
        return start > at && start < end && start + word.length > end;
      })) continue;
      return true;
    }
    return false;
  }

  const RELATED = 8;
  function matchLevel(row, token, setTitle) {
    if (row.hay.includes(token)) {
      const [titles, aliases, captions, keywords, concepts, roles, sets, related, labels, descriptions] = row.fields;
      if (titles.includes(token)) return 0;
      if (aliases.includes(token)) return 1;
      if (row.roleName === token) return 1;
      const titleHit = titles.some(v => contains(v, token, keywords));
      if (titleHit && keywords.includes(token)) return 2;
      if (titleHit) return 3;
      if (captions.some(v => contains(v, token))) return 2;
      if (keywords.includes(token)) return 4;
      if (keywords.some(v => contains(v, token)) || concepts.includes(token)) return 5;
      // 别套的名称不能仅凭共享成员带出当前专题。
      const setMatch = setTitle === undefined ? sets.includes(token) :
        setTitle === token || row.memberTerms?.includes(token);
      if (roles.some(v => contains(v, token)) || setMatch) return 6;
      if (row.compound?.includes(token)) return 7;
      if (related.includes(token)) return RELATED;
      if (labels.includes(token)) return RELATED + 1;
      if (descriptions.some(v => contains(v, token))) return RELATED + 2;
      return -1;
    }
    return row.compound?.includes(token) ? 7 : -1;
  }

  function rank(row, tokens, phrase, stride, setTitle) {
    if (row.fields[0][0] === phrase) return 0;
    let worst = 0;
    let sum = 0;
    for (const token of tokens) {
      const level = matchLevel(row, token, setTitle);
      if (level < 0) return -1;
      worst = Math.max(worst, level);
      sum += level;
    }
    return 1 + worst * stride + sum;
  }

  // 只差一个维度的记录仍计入该维度，便于在空结果时放宽条件。
  function query(source, text, filters = {}) {
    const phrase = normalize(text);
    const tokens = tokenize(phrase);
    const stride = tokens.length * (RELATED + 2) + 1;
    const selected = Object.entries(filters).filter(([, values]) => values.length);
    const counts = Object.create(null);
    const relaxed = Object.create(null);
    let textMatches = 0;
    const rows = [];
    const scores = new Map();
    let directCount = 0;
    for (const row of source) {
      const score = tokens.length ? rank(row, tokens, phrase, stride) : 0;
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
        if (score <= RELATED * stride) directCount++;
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
    return { rows, directCount, counts, relaxed, textMatches };
  }

  const compactSetText = value => normalize(value).replace(/[\s\p{P}]+/gu, "");

  // 专题名可以记得不完整。先找两个连续片段，再容许长词错一个字。
  // 短词不能只用一个相同的字猜测，也不把猜测算作单图命中。
  function nearSetTitle(title, word, original) {
    if (word.length < 4 || word.length > title.length + 1) return false;
    // 从两个连续字开始，允许漏记两个字。首尾都记对时再放宽到四个。
    for (let at = title.indexOf(word.slice(0, 2)); at >= 0; at = title.indexOf(word.slice(0, 2), at + 1)) {
      let matched = 2;
      const gap = at === 0 && title.endsWith(word.at(-1)) ? 4 : 2;
      for (let i = at + 2; i < title.length && i < at + word.length + gap; i++) {
        if (title[i] !== word[matched]) continue;
        matched++;
        if (matched === word.length) return true;
      }
    }
    for (let cut = 2; cut <= word.length - 2; cut++) {
      const start = title.indexOf(word.slice(0, cut));
      if (start < 0) continue;
      const end = title.indexOf(word.slice(cut), start + cut);
      if (end >= 0 && end - start - cut <= 6) return true;
    }
    // 错字只比对完整短标题或标点分隔的短语，避免「奶蛙的猫」撞上「奶蛙的流行文化清单」。
    return normalize(original).split(/[\s\p{P}]+/u).some(part => {
      if (Math.abs(part.length - word.length) > 1 || part.length < 4) return false;
      let i = 0;
      while (i < word.length && part[i] === word[i]) i++;
      if (part.length !== word.length) {
        const [longer, shorter] = part.length > word.length ? [part, word] : [word, part];
        return i > 0 && i < shorter.length && longer.slice(i + 1) === shorter.slice(i);
      }
      return part.slice(i + 1) === word.slice(i + 1) ||
        (part[i] === word[i + 1] && part[i + 1] === word[i] && part.slice(i + 2) === word.slice(i + 2));
    });
  }

  function approximateSet(set, title, word) {
    if (!/^[\p{Script=Han}]{3,24}$/u.test(word)) return false;
    if (nearSetTitle(title, word, set.title)) return true;
    // 三字口语可以跨专题名和成员取证，如「晾衣」与「衣服」。
    for (let cut = 2; cut < word.length; cut++) {
      if (!title.includes(word.slice(0, cut))) continue;
      const tail = word.slice(cut - 1);
      if (set.rows.some(row => row.fields[0].some(v => v.includes(tail)) ||
          row.fields[1].some(v => v.includes(tail)) || row.fields[3].some(v => v.includes(tail)))) return true;
    }
    return false;
  }

  function searchSets(index, text) {
    const phrase = normalize(text);
    const tokens = tokenize(phrase);
    const stride = tokens.length * (RELATED + 2) + 1;
    const sets = [...index.setById.values()];
    if (!phrase) return sets;
    const needle = compactSetText(phrase);
    const matches = [];
    for (const set of sets) {
      const title = compactSetText(set.title);
      const setTitle = normalize(set.title);
      const tier = setTitle === phrase ? 0
        : needle && title === needle ? 1
        : needle && title.includes(needle) ? 2
        : needle && compactSetText(set.description).includes(needle) ? 3 : 4;
      // 只统计直接命中的不同成员，避免大专题靠弱相关图片挤到前面。
      const members = [];
      let best = Infinity;
      if (tokens.length) for (const row of new Set(set.rows)) {
        const score = rank(row, tokens, phrase, stride, setTitle);
        if (score < 0 || score > RELATED * stride) continue;
        if (score < best) {
          best = score;
          members.unshift(row);
        } else members.push(row);
      }
      if (tier < 4 || members.length) matches.push({ set, tier, best, members });
      else if (approximateSet(set, title, needle)) matches.push({ set, tier: 5, best, members });
    }
    matches.sort((a, b) => a.tier - b.tier || a.best - b.best ||
      Math.min(4, b.members.length) - Math.min(4, a.members.length));
    return matches.map(({ set, members, tier }) => ({ ...set, matchedRows: members, approximate: tier >= 5 }));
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
    catalog, query, searchSets, page, mediaOf, related, browseRows, facetValues
  };
})(typeof window !== "undefined" ? window : globalThis);
