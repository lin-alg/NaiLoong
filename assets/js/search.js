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
    const titleSegments = new Map();
    const mediaNames = new Set(chars.flatMap(char => [...char.subs.values()]
      .map(sub => normalize(sub.meta.name || "")).filter(Boolean)));
    const lexicon = vocabulary(rows, setById, mediaNames, titleSegments);
    return { rows, byId, roles, dimensions, terms, setById, minCount, lexicon, recommendations: recommendationIndex(rows, terms, lexicon, titleSegments) };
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
  // 从全库提取词界，收藏和专题范围内也按同样方式理解查询。
  const rowVocabulary = new WeakMap();
  function vocabulary(rows, sets, media, titleSegments) {
    const words = new Set(), pairs = new Set(), context = new Set(), compounds = new Set();
    function collect(value) {
      if (value.length < 2 || words.has(value)) return;
      words.add(value);
      for (let i = 1; i < value.length; i++) {
        const pair = value.slice(i - 1, i + 1);
        if (/^\p{Script=Han}{2}$/u.test(pair)) pairs.add(pair);
      }
    }
    const titles = [...sets.values()].map(set => [normalize(set.title), compactSetText(set.title)]);
    const setNames = new Map(titles.filter(([, key]) => key).map(([title, key]) => [key, title]));
    const fragments = new Set(titles.flatMap(([title]) => title.split(/[\s\p{P}]+/u)));
    // 一张图里的同一用词只计一次。专题标题不重复计入每位成员。
    const frequency = new Map();
    const boundaries = new Set();
    const lexicon = { words, pairs, context, compounds, titles, setNames, fragments, frequency,
      size: rows.length, media, spellings: new Set(), boundaries };
    for (const row of rows) {
      rowVocabulary.set(row, lexicon);
      const seen = new Set();
      function indexWord(word) {
        collect(word);
        seen.add(word);
        for (let j = 1; j < word.length; j++) {
          const pair = word.slice(j - 1, j + 1);
          if (pairs.has(pair)) seen.add(pair);
        }
      }
      for (const k of [0, 1, 2, 3, 4, 7]) row.fields[k].forEach(indexWord);
      row.memberTerms?.forEach(indexWord);
      const title = row.fields[0][0];
      if (title && segmenter) {
        row.titleWords = new Set();
        const segments = segmentsOf(title);
        titleSegments.set(title, segments);
        for (const part of segments) {
          if (!part.isWordLike) continue;
          row.titleWords.add(part.segment);
          if (part.segment.length >= 3) {
            boundaries.add(part.segment);
            seen.add(part.segment);
          }
        }
      }
      for (const k of [0, 1, 3]) {
        for (const word of row.fields[k]) {
          if (/^\p{Script=Han}{4,24}$/u.test(word)) lexicon.spellings.add(word);
        }
      }
      for (const word of seen) frequency.set(word, (frequency.get(word) || 0) + 1);
      row.fields[5].forEach(word => context.add(word));
      row.compound?.forEach(word => compounds.add(word));
    }
    for (const [title] of titles) collect(normalize(title));
    return lexicon;
  }

  // 给分词和双字片段提供同一套词界。缺少分词器时仍使用本地词典。
  const segmenter = typeof Intl.Segmenter === "function" && new Intl.Segmenter("zh", { granularity: "word" });
  function segmentsOf(text) {
    return segmenter ? [...segmenter.segment(text)] : [];
  }

  function known(word, lex) {
    return lex && (lex.words.has(word) || lex.context.has(word) || lex.fragments.has(word) ||
      lex.compounds.has(word) || lex.setNames.has(compactSetText(word)));
  }

  function hasSubject(word, lex) {
    if (!lex || !word) return false;
    if (known(word, lex) || lex.frequency.has(word)) return true;
    // 只有修饰语边界需要检查短语片段，例如登记为完整院名的后半段。
    for (const text of lex.words) if (text.includes(word)) return true;
    return false;
  }

  // 把提问、请求动作、量词分开消化，中间一旦遇到完整名称就停。
  // 例如“能不能 + 给我 + 来张 + …”中的“不”和“有没有”中的“没”不是排除条件。
  const requestStart = /^(?:(?:你们?|谁|大家)?(?:还有没有|有没有|有没)|谁有|哪里能|能不能|能否|谁能|请问有?|麻烦|帮忙|我记得|就是|请?给我|发我|请?帮我|(?:我想用|我想要|我要|想要)(?:个|张|套)?|我想|关于|正在|好像在|很|[\p{Script=Han}]{1,5}风格的)/u;
  const actionStart = /^(?:请|想)?(?:找找|找到|找|搜索|搜搜|搜|来|看看|发(?=[张个套一]))(?:一下|一找)?(?:张|个|套)?/u;
  const quantityStart = /^(?:求(?=一|个|张|套)|有?[这那一几][个张套组种只]|有个)/u;
  const requestEnd = /(?:\.(?:jpe?g|png|webp|gif)|在哪里|叫什么|有吗|求分享|发我一下|我了|了|吧|呀|啊|呢|吗|啦|的)$/u;
  const carrierEnd = /的?(?:相关的?|类似的?)?(?:[那这]?一?[个张种套组])?(?:高清)?(?:表情包|表情图|表情|图片|照片|大图|梗图|场景|名?场面|画面|样子|动作|系列|专题|合集|特辑|(?<!动|静)图|(?:[那这]一?|一)[套组个张种])$/u;
  const negative = /[不没非]|^别|别再|去掉|排除/u;

  function stripFrame(raw, lex) {
    let phrase = raw;
    for (let pass = 0; pass < 12 && !known(phrase, lex); pass++) {
      // 先认出带标点的完整标题，再去掉末尾标点。保留“求救”等不可拆的词。
      if (phrase.startsWith("求") && !quantityStart.test(phrase)) {
        const rest = phrase.slice(1);
        if ((rest.length > 1 || (segmentsOf(phrase).length > 1 && !hasSubject(phrase, lex))) &&
            (hasSubject(rest, lex) || queryParts(rest, lex).length)) {
          phrase = rest;
          continue;
        }
      }
      const intro = phrase.replace(requestStart, "").trim();
      const start = intro === phrase ? phrase.replace(actionStart, "").trim() : intro;
      if (start && start !== "图" && start !== phrase && (start.length > 1 || phrase.length > 2 || raw !== phrase)) {
        phrase = start;
        continue;
      }
      const counted = phrase.replace(quantityStart, "").trim();
      if (counted && counted !== phrase) {
        // “一只…”也可能就是标题开头。修饰完整题名时只去掉外层的量词。
        const named = lex && lex.titles.some(([title]) => phrase.startsWith(title));
        if (!named && !hasSubject(phrase, lex)) {
          phrase = counted;
          continue;
        }
      }
      // “形容词的主体”只忽略没有独立证据的前半段。已知的动作、物件保留作组合匹配。
      const modifier = phrase.match(/^([^的\s]{1,8})的(.{1,80})$/u);
      if (modifier && !lex?.media.has(modifier[2]) && !modifier[1].includes("得") &&
          !negative.test(modifier[1]) && !hasSubject(modifier[1], lex) && !queryParts(modifier[1], lex).length &&
          (known(modifier[2], lex) || (!carrierEnd.test(modifier[2]) && !requestEnd.test(modifier[2]) &&
            (hasSubject(modifier[2], lex) || queryParts(modifier[2], lex).length)))) {
        phrase = modifier[2];
        continue;
      }
      const clean = phrase.replace(/^[“「《]+|[”」》？?!！。~～]+$/gu, "").trim();
      const end = clean !== phrase ? clean : phrase.replace(carrierEnd, "").trim();
      const next = end !== phrase ? end : phrase.replace(requestEnd, "").trim();
      if (!next || next === phrase || (next.length === 1 && phrase.length <= 2 && raw === phrase && clean === phrase)) break;
      phrase = next;
    }
    const verb = phrase.match(/^(\p{Script=Han})得[^不没非别]{1,5}$/u);
    if (verb && !hasSubject(phrase, lex) && !queryParts(phrase, lex).length && hasSubject(verb[1], lex)) return verb[1];
    return phrase;
  }

  // 完整词优先，双字片段用来补足标题里没有单列的动作和物件。
  function queryParts(phrase, lex) {
    if (!lex || phrase.length < 3 || phrase.length > 80 || !/\p{Script=Han}/u.test(phrase) ||
        negative.test(phrase) || lex.compounds.has(phrase)) return [];
    const needle = compactSetText(phrase);
    if (needle && lex.titles.some(([title, compact]) => compact.includes(needle) ||
        (needle.length <= 24 && nearSetTitle(compact, needle, title)))) return [];
    if (lex.words.has(phrase)) {
      for (let split = 2; split <= phrase.length - 2; split++) {
        const left = phrase.slice(0, split), right = phrase.slice(split);
        if (lex.words.has(left) && lex.words.has(right)) return [left, right];
      }
      return [];
    }
    // 泛指宾语单独出现时没有区分度，如“吃东西”应依据动作找图。
    const action = phrase.match(/^([吃喝买卖拿搬送找看写读玩做])(?:点|些|一点|一些)?东西$/u);
    if (action && hasSubject(action[1], lex)) return [action[1]];
    const segments = segmentsOf(phrase);
    const candidates = [];
    for (let start = 0; start < phrase.length - 1; start++) {
      for (let end = Math.min(start + 20, phrase.length); end >= start + 2; end--) {
        const word = phrase.slice(start, end);
        const strong = lex.words.has(word) || lex.context.has(word) || lex.fragments.has(word);
        if (!strong && !lex.boundaries.has(word) && (word.length !== 2 || !lex.pairs.has(word) || /[的了在和与是个张]/u.test(word))) continue;
        if (/^[a-z0-9]+$/.test(word) && !contains(phrase, word)) continue;
        if (phrase.length === 3 && !lex.context.has(word) &&
            !(start === 1 && /^[我想过好太在正很大小喝吃看穿坐骑]/u.test(phrase)) &&
            !(start === 0 && /[上中里下呀啊呢]$/u.test(phrase))) continue;
        // “洗衣服”不能仅因结尾相同而被拆成某个“衣服”查询。
        const nested = segments.some(p => p.segment.length > word.length &&
          p.index <= start && p.index + p.segment.length >= end);
        if (nested && !(start === 1 && /^[我想过好太在正很大小]/u.test(phrase))) continue;
        candidates.push({ word, start, end, strong });
        break;
      }
    }
    candidates.sort((a, b) => b.strong - a.strong || b.word.length - a.word.length);
    const selected = [];
    for (const part of candidates) {
      if (selected.some(p => {
        if (p.end <= part.start || part.end <= p.start) return false;
        // 两个独立词能共享边界，如动作的尾字同时是物件的首字。
        const nested = (part.start >= p.start && part.end <= p.end) ||
          (p.start >= part.start && p.end <= part.end);
        return nested || !p.strong || !part.strong;
      })) continue;
      selected.push(part);
      if (selected.length === 8) break;
    }
    // 两个生造片段不能压过已能连续命中的完整名称。
    if (phrase.length === 4 && selected.length === 2 && selected.every(p => !p.strong)) return [];
    // 长查询孤立命中一个未登记的双字片段，往往只是偶然重字。
    if (selected.length === 1 && !selected[0].strong && selected[0].word.length === 2 &&
        phrase.length >= 6 && !/[的了在上下里]/u.test(phrase)) return [];
    const parts = [...new Set(selected.map(p => p.word))];
    for (const { word } of selected) {
      const stem = word.replace(/[人者师]$/u, "");
      if (stem !== word && lex.words.has(stem) && !parts.includes(stem)) parts.push(stem);
    }
    if (!parts.some(p => !lex.context.has(p))) {
      if (parts.length === 1) {
        const rest = phrase.replace(parts[0], "").replace(/^[在的]|的$/gu, "");
        if (/^\p{Script=Han}$/u.test(rest) && !phrase.includes("的")) return [parts[0], rest];
      }
      return [];
    }
    return parts;
  }

  // 只在首字相同且候选唯一时纠正长词，避免把短词、否定句或完整专题猜成另一张图。
  function correctionFor(phrase, lex) {
    if (!lex || !/^\p{Script=Han}{4,24}$/u.test(phrase) || negative.test(phrase) ||
        hasSubject(phrase, lex)) return;
    let match;
    for (const word of lex.spellings) {
      if (negative.test(word) || word[0] !== phrase[0] || !oneEdit(word, phrase)) continue;
      if (match) return;
      match = word;
    }
    return match;
  }

  function planQuery(text, lex) {
    const raw = normalize(text);
    let phrase = stripFrame(raw, lex);
    let preference;
    // 角色和媒体由当前目录决定，仅作为自然语言偏好，不替代显式筛选。
    if (lex && !known(phrase, lex)) {
      for (const term of lex.context) {
        if (term.length < 2 || term.length >= phrase.length) continue;
        const prefix = phrase.startsWith(term) && phrase[term.length].trim()
          ? phrase.slice(term.length).replace(/^(?:正在|在|的)/, "") : "";
        const suffix = phrase.endsWith("的" + term) ? phrase.slice(0, -term.length - 1) : "";
        if (!prefix && !suffix) continue;
        // 明确的媒体后缀优先拆出，让前面的完整角色叫法仍可直接命中。
        if (prefix && [...lex.media].some(media => phrase.endsWith("的" + media))) continue;
        preference = term;
        phrase = stripFrame(suffix || prefix, lex);
        break;
      }
    }
    // 全名中的逗号、顿号和空格属于专题名称，不把它们拆成多个必选词。
    const setName = lex?.setNames.get(compactSetText(phrase));
    const tokens = tokenize(phrase);
    const correction = !setName && correctionFor(phrase, lex);
    const parts = setName ? [] : queryParts(phrase, lex);
    const stride = Math.max(tokens.length, parts.length) * (RELATED + 2) + 1;
    const residue = parts.reduce((rest, part) => rest.replace(part, ""), phrase);
    const complete = parts.length > 1 && /^[\s的在上下里中着和与]*$/u.test(residue);
    // 词频在整个图库中计算，避免筛选或切换专题后查询含义改变。
    const weights = new Map();
    for (const word of parts) {
      const count = lex.frequency.get(word) || 1;
      const idf = Math.log1p((lex.size + 1) / count);
      const weight = lex.context.has(word) ? 0 : idf * (lex.words.has(word) ? 2 : 1);
      weights.set(word, weight);
    }
    return { raw, phrase, tokens, parts, stride, lex, preference, complete, weights, correction, setName };
  }

  function plannedRank(row, plan, setTitle) {
    const { raw, phrase, tokens, parts, stride, lex } = plan;
    if (raw !== phrase && row.fields[0][0] === raw) return 0;
    const score = rank(row, tokens, phrase, stride, setTitle);
    const penalty = plan.preference && !row.fields[5].includes(plan.preference) ? 1 : 0;
    if (score >= 0) return penalty ? 11 * stride + score / stride : score;
    if (plan.setName && (setTitle === undefined ? row.fields[6].includes(plan.setName) : setTitle === plan.setName)) {
      return 6 * stride + 1 + penalty;
    }
    if (plan.correction) {
      const corrected = matchLevel(row, plan.correction, setTitle);
      if (corrected >= 0 && corrected < RELATED) return 11 * stride + corrected + penalty;
    }
    if (!parts.length) return -1;
    let hits = 0, quality = 0, core = false, weight = 0, worst = 0;
    for (const word of parts) {
      const level = matchLevel(row, word, setTitle);
      if (level < 0) continue;
      hits++;
      quality += level;
      worst = Math.max(worst, level);
      if (!lex.context.has(word)) {
        core = true;
        weight += plan.weights.get(word);
      }
    }
    if (!core) return -1;
    if (!penalty && plan.complete && hits === parts.length && worst < RELATED) {
      return (RELATED - 1) * stride + quality + 1;
    }
    // 所有部分命中都排在完整匹配之后。具体词覆盖越高，分数越小。
    return (12 + 100 / (1 + weight) + penalty * 2) * stride + quality / hits;
  }

  function matchLevel(row, token, setTitle) {
    if (row.hay.includes(token)) {
      const [titles, aliases, captions, keywords, concepts, roles, sets, related, labels, descriptions] = row.fields;
      if (titles.includes(token)) return 0;
      if (aliases.includes(token)) return 1;
      if (row.roleName === token) return 1;
      const titleHit = titles.some(v => contains(v, token, keywords));
      // 别套的名称不能仅凭共享成员带出当前专题。
      const setMatch = setTitle === undefined ? sets.includes(token) :
        setTitle === token || row.memberTerms?.includes(token);
      // 单字在复合词中出现的意义不一定相同，有独立词界或多个具体叫法支持的优先。
      if (/^\p{Script=Han}$/u.test(token) && !keywords.includes(token)) {
        if (setMatch || keywords.filter(w => w.endsWith(token)).length > 1) return 2;
        if (titleHit && row.titleWords?.has(token) && titles[0].length <= 2) return 2;
        if (titleHit && titles[0].startsWith(token)) return row.titleWords?.has(token) ? 3 : 4;
        if (titleHit && row.titleWords && !row.titleWords.has(token) &&
            !captions.includes(token) && !concepts.includes(token) && !setMatch) return 6;
      }
      if (titleHit && keywords.includes(token)) return 2;
      if (titleHit) return 3;
      if (captions.some(v => contains(v, token))) return 2;
      if (keywords.includes(token)) return 4;
      if (keywords.some(v => contains(v, token)) || concepts.includes(token)) return 5;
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
    const plan = planQuery(text, rowVocabulary.get(source[0]));
    const { tokens, stride } = plan;
    const selected = Object.entries(filters).filter(([, values]) => values.length);
    const counts = Object.create(null);
    const relaxed = Object.create(null);
    let textMatches = 0;
    const rows = [];
    const scores = new Map();
    let directCount = 0;
    for (const row of source) {
      const score = tokens.length ? plannedRank(row, plan) : 0;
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
    return normalize(original).split(/[\s\p{P}]+/u).some(part => part.length >= 4 && oneEdit(part, word));
  }

  function oneEdit(part, word) {
    if (Math.abs(part.length - word.length) > 1 || part === word) return false;
    let i = 0;
    while (i < word.length && part[i] === word[i]) i++;
    if (part.length !== word.length) {
      const [longer, shorter] = part.length > word.length ? [part, word] : [word, part];
      return i > 0 && i < shorter.length && longer.slice(i + 1) === shorter.slice(i);
    }
    return part.slice(i + 1) === word.slice(i + 1) ||
      (part[i] === word[i + 1] && part[i + 1] === word[i] && part.slice(i + 2) === word.slice(i + 2));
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
    const plan = planQuery(text, index.lexicon);
    const { phrase, parts, tokens, stride } = plan;
    const sets = [...index.setById.values()];
    if (!phrase) return sets;
    const needle = compactSetText(phrase);
    // 三字纠错只允许唯一候选，任何现有标题包含原词时都保留原意。
    let shortMatch;
    if (/^\p{Script=Han}{3}$/u.test(needle) && !negative.test(needle) &&
        !index.lexicon.titles.some(([, title]) => title.includes(needle))) {
      const candidates = sets.filter(set => normalize(set.title).split(/[\s\p{P}]+/u)
        .some(part => part.length === 3 && part.slice(0, 2) === needle.slice(0, 2)));
      if (candidates.length === 1) shortMatch = candidates[0];
    }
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
      let best = Infinity, partial = Infinity;
      if (tokens.length) for (const row of new Set(set.rows)) {
        const score = plannedRank(row, plan, setTitle);
        if (score >= 11 * stride) partial = Math.min(partial, score);
        if (score < 0 || score > RELATED * stride) continue;
        if (score < best) {
          best = score;
          members.unshift(row);
        } else members.push(row);
      }
      if (tier < 4 || members.length) {
        // 同样能匹配到成员时，主题集中的专题优先。平滑小样本，避免单图专题占优。
        const coverage = members.length / (set.rows.length + 4);
        const relevance = Math.log2(1 + members.length) * coverage;
        // 简介只有一句顺带提及，弱于多张直接命中。保留短词的明确简介命中。
        const priority = tier === 4 && members.length >= 2 && phrase.length > 1 ? 3 : tier;
        matches.push({ set, tier: priority, best, members, relevance });
      }
      else if (set === shortMatch || approximateSet(set, title, needle)) matches.push({ set, tier: 5, best, members });
      else if (parts.length || partial < Infinity) {
        const intro = compactSetText(set.description);
        let weight = 0;
        for (const word of parts) {
          const value = plan.weights.get(word);
          if (title.includes(word)) weight += value;
          else if (intro.includes(word)) weight += value * 0.75;
        }
        // 标题和简介的片段与单张部分命中共用尺度，标题命中修饰词不能压过主体。
        if (weight) partial = Math.min(partial, (12 + 100 / (1 + weight)) * stride);
        if (partial < Infinity) matches.push({ set, tier: 6, best: partial, members });
      }
    }
    matches.sort((a, b) => a.tier - b.tier ||
      (a.tier === 3 && phrase.length > 1 ? b.relevance - a.relevance : 0) ||
      a.best - b.best || Math.min(4, b.members.length) - Math.min(4, a.members.length));
    return matches.map(({ set, members, tier }) => ({ ...set, matchedRows: members, approximate: tier >= 5 }));
  }

  function page(rows, requested, size) {
    const pages = Math.max(1, Math.ceil(rows.length / size));
    const number = Math.max(1, Math.min(requested, pages));
    const start = (number - 1) * size;
    return { number, pages, start, items: rows.slice(start, start + size) };
  }

  // 先找同组里离当前成员最近的作品，再补同套的其他款式。跨合集去重。
  function related(index, row, limit, activeSet) {
    const found = new Set();
    const ids = row.sets.includes(activeSet) ? [activeSet, ...row.sets.filter(id => id !== activeSet)] : row.sets;
    for (const sameGroup of [true, false]) {
      for (const id of ids) {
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

  // 同套顺序与相似表达分开计算。分类大类只用于加分，不能单独产生候选。
  function recommendationIndex(rows, terms, lexicon, titleSegments) {
    const postings = new Map(), signals = new Map();
    const dictionary = new Set(), synonyms = new Map();
    for (const row of rows) for (const word of row.fields[1].concat(row.fields[3])) dictionary.add(word);
    for (const value of terms.get("reaction")?.values() || []) {
      for (const word of value.synonyms || []) synonyms.set(normalize(word), normalize(value.zh));
    }
    // 只用登记过的具体词补充分词遗漏，避免拆单字或遍历整个词表。
    const broad = new Set(lexicon.context);
    for (const [key, values] of terms) {
      if (key === "reaction") continue;
      for (const value of values.values()) broad.add(normalize(value.zh));
    }
    const prefixes = new Map();
    for (const word of dictionary) {
      if (word.length < 2) continue;
      const start = word.slice(0, 2);
      if (!prefixes.has(start)) prefixes.set(start, []);
      prefixes.get(start).push(word);
    }
    const generic = /^(?:一个|一只|一起|什么|自己|没有|还是|大家|怎么|不是|不要|这个|那个|正在|可以|模式|系列|大学|学院|中国|表情|切换|看着|站在|坐在|变成|头上|手里|拿着|双手|少年|少女|世界|今天|时候|起来|里面|上面|下面|旁边|背后|东西|只有|这样|已经|最后|还有|突然|一下|我们|出来|不同|版本|黑色|白色|黄色|红色|蓝色|绿色|粉色|金色)$/u;
    for (const row of rows) {
      const words = new Map();
      function record(word, weight) {
        if (word.length < 2 || broad.has(word) || generic.test(word)) return;
        words.set(word, Math.max(weight, words.get(word) || 0));
        const synonym = synonyms.get(word);
        if (synonym && synonym !== word) words.set(synonym, Math.max(2, words.get(synonym) || 0));
      }
      for (const word of [...row.fields[1], ...row.fields[3]]) record(word, 3);
      if (row.fields[3].length) record(row.fields[3][0], 5);
      for (const word of row.memberTerms || []) record(word, 2);
      for (const slug of row.facets.reaction || []) {
        const value = terms.get("reaction")?.get(slug);
        if (value) record(normalize(value.zh), 4);
      }
      for (const text of row.fields[0].concat(row.fields[2])) {
        const segments = titleSegments.get(text) || segmentsOf(text);
        for (const part of segments) {
          if (part.isWordLike && /^\p{Script=Han}{2,}$/u.test(part.segment)) record(part.segment, 2);
        }
        for (let j = 0; j < text.length - 1; j++) {
          for (const word of prefixes.get(text.slice(j, j + 2)) || []) {
            if (!text.startsWith(word, j) || !contains(text, word, row.fields[3])) continue;
            if (segments.some(p => p.index <= j && p.segment.length > word.length &&
                p.index + p.segment.length >= j + word.length)) continue;
            record(word, 4);
          }
        }
      }
      signals.set(row, words);
      for (const word of words.keys()) {
        if (!postings.has(word)) postings.set(word, []);
        postings.get(word).push(row);
      }
    }
    return { postings, signals };
  }

  function sharedTitle(a, b, word) {
    return a.fields[0].some(text => b.fields[0].some(other =>
      text.includes(word) && other.includes(word) && text.length >= 3 &&
      (other.includes(text) || text.includes(other) || (text.endsWith(word) && other.endsWith(word)))));
  }

  function similar(index, row, limit = 3) {
    const { postings, signals } = index.recommendations;
    const matches = new Map();
    for (const [word, weight] of signals.get(row) || []) {
      const bucket = postings.get(word);
      if (bucket.length > 80) continue;
      for (const other of bucket) {
        if (!other.item.id || other === row || (other.item.url && other.item.url === row.item.url) ||
            other.sets.some(id => row.sets.includes(id))) continue;
        const strength = weight + signals.get(other).get(word);
        const titleA = row.fields[0][0].includes(word), titleB = other.fields[0][0].includes(word);
        if (strength <= 4 && word.length < 3 && !sharedTitle(row, other, word)) continue;
        // 仅靠次要物件跨到另一张标题时，需要对方也有独立标注支持。
        if (titleA !== titleB) {
          const named = titleA ? row : other, described = titleA ? other : row;
          if (described.fields[3].length === 1 && described.fields[3].includes(word) &&
              !named.fields[3].includes(word) && !named.fields[1].includes(word)) continue;
        }
        // 一方只把该词列为次要细节时，需要另一条具体证据，不能只靠相同大类。
        const secondaryA = !titleA && row.fields[3].indexOf(word) > 0;
        const secondaryB = !titleB && other.fields[3].indexOf(word) > 0;
        const incidental = ((secondaryA || secondaryB) && !titleA && !titleB) ||
          (secondaryA && row.fields[3].indexOf(word) > 1) || (secondaryB && other.fields[3].indexOf(word) > 1);
        // 标题里的实体比背景道具优先，双方都只在次要关键词中提到时降权。
        const central = titleA && titleB;
        const score = strength * (central ? 2 : 1) / Math.log2(3 + bucket.length);
        const hit = matches.get(other) || { row: other, score: 0, best: 0 };
        if (!incidental || hit.score) hit.supported = true;
        hit.score += score;
        if (score > hit.best) {
          hit.best = score;
          hit.reason = word;
        }
        matches.set(other, hit);
      }
    }
    for (const hit of matches.values()) {
      if (hit.row.charMeta.id === row.charMeta.id) hit.score *= 1.15;
      for (const key of index.terms.keys()) {
        if (row.facets[key]?.some(v => hit.row.facets[key]?.includes(v))) {
          hit.score *= 1.5;
        }
      }
    }
    const sorted = [...matches.values()].filter(hit => hit.supported).sort((a, b) => b.score - a.score);
    const seen = new Set([row.item.title]);
    return sorted.filter(hit => {
      if (seen.has(hit.row.item.title) || hit.score < sorted[0].score * 0.65) return false;
      seen.add(hit.row.item.title);
      return true;
    }).slice(0, limit);
  }

  global.MemeSearch = {
    buildTagIndex,
    resolveRawTags,
    labelsOf,
    buildList,
    search,
    tokenize,
    matchedCount,
    catalog, query, searchSets, page, mediaOf, related, similar, browseRows, facetValues
  };
})(typeof window !== "undefined" ? window : globalThis);
