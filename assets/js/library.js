(function (global) {
  "use strict";

  const SHELF_SPEED = 52;

  function shuffle(items, random = Math.random) {
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i -= 1) {
      const j = Math.floor(random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  // 每次独立随机，只避开最近看过的几张；没有轮次边界，也不会突然重新洗牌。
  function createSetStream(sets, random = Math.random) {
    const recent = [];
    const historyLimit = Math.min(12, Math.max(0, sets.length - 1));
    return () => {
      if (!sets.length) return null;
      let next;
      for (let attempt = 0; attempt < 8; attempt += 1) {
        next = sets[Math.floor(random() * sets.length)];
        if (!recent.includes(next)) break;
      }
      if (recent.includes(next)) next = sets.find(set => !recent.includes(set)) || next;
      recent.push(next);
      if (recent.length > historyLimit) recent.shift();
      return next;
    };
  }

  // 右侧不断补卡、左侧回收，只由时间驱动；标准动效下不允许手动横滑。
  function createShelfScroller(target, options = {}) {
    const doc = options.document || global.document;
    const media = options.matchMedia || (query => global.matchMedia(query));
    const request = options.requestAnimationFrame || (fn => global.requestAnimationFrame(fn));
    const cancel = options.cancelAnimationFrame || (id => global.cancelAnimationFrame(id));
    const motion = media("(prefers-reduced-motion: reduce)");
    const mobileWave = media("(max-width: 760px)");
    const draw = options.draw || createSetStream(options.sets || [], options.random);
    const createCard = options.createCard;
    const onAppend = options.onAppend;
    const listeners = [];
    const cards = [];
    let metrics = [];
    let shelfWidth = 0;
    let gap = 0;
    let travel = 0;
    let enabled = true;
    let visible = true;
    let hovered = false;
    let frame = 0;
    let lastAt = 0;
    let observer;
    let resizeObserver;
    const canAuto = () => enabled && visible && !doc.hidden && !hovered && !motion.matches && cards.length > 0;
    const waveActive = () => mobileWave.matches && !motion.matches;

    function listen(node, type, handler, settings) {
      node.addEventListener(type, handler, settings);
      listeners.push([node, type, handler, settings]);
    }

    function updateTilt() {
      if (!shelfWidth || !metrics.length) return;
      if (!waveActive()) {
        for (const card of cards) {
          if (!card._shelfTilt) continue;
          card.style.removeProperty("--shelf-tilt");
          card._shelfTilt = null;
        }
        return;
      }
      const left = target.scrollLeft;
      for (let i = 0; i < metrics.length; i += 1) {
        const card = cards[i];
        const metric = metrics[i];
        const center = metric.left + metric.width / 2 - left;
        if (center + metric.width / 2 < 0 || center - metric.width / 2 > shelfWidth) continue;
        // 空间相位形成相邻卡片的错位，累计行程保证回收卡片时角度不跳变。
        const phase = center / 240 + travel / 60;
        const tilt = Math.sin(phase) * 6 + metric.base;
        const value = tilt.toFixed(2) + "deg";
        if (metric.tilt !== value) {
          card.style.setProperty("--shelf-tilt", value);
          card._shelfTilt = value;
          metric.tilt = value;
        }
      }
    }

    function widthOf(card) {
      const width = global.getComputedStyle ? parseFloat(global.getComputedStyle(card).width) : card.offsetWidth;
      return Number.isFinite(width) && width > 0 ? width : card.offsetWidth;
    }

    function metricOf(card) {
      return {
        left: card.offsetLeft,
        width: widthOf(card),
        base: Number(card.dataset.shelfTiltBase) || 0,
        tilt: card._shelfTilt || null
      };
    }

    function measure() {
      shelfWidth = target.clientWidth;
      gap = global.getComputedStyle ? parseFloat(global.getComputedStyle(target).columnGap) || 0 : 0;
      metrics = cards.map(metricOf);
      updateTilt();
    }

    function appendCards(count) {
      if (!createCard) return;
      const needsMeasure = !metrics.length;
      const step = metrics.length > 1 ? metrics[1].left - metrics[0].left : metrics.length ? metrics[0].width + gap : 0;
      const width = metrics.length ? metrics[metrics.length - 1].width : 0;
      for (let i = 0; i < count; i += 1) {
        const set = draw();
        const card = set && createCard(set);
        if (!card) break;
        card.dataset.shelfTiltBase = String(cards.length % 2 ? 1.2 : -1.2);
        const last = metrics[metrics.length - 1];
        cards.push(card);
        metrics.push({
          left: last ? last.left + step : 0,
          width,
          base: Number(card.dataset.shelfTiltBase) || 0,
          tilt: null
        });
        target.append(card);
        onAppend?.(card);
      }
      if (needsMeasure) measure();
      else if (waveActive()) updateTilt();
    }

    function ensureContent() {
      if (!createCard) return;
      const buffer = Math.max(360, shelfWidth);
      const last = metrics[metrics.length - 1];
      const contentRight = last ? last.left + last.width : 0;
      const remaining = contentRight - (target.scrollLeft + shelfWidth);
      if (cards.length >= 6 && remaining >= buffer) return;
      const average = metrics.length
        ? metrics.reduce((sum, metric) => sum + metric.width + gap, 0) / metrics.length
        : 240;
      const needed = Math.max(6 - cards.length, Math.ceil((buffer - remaining) / average) + 1, 2);
      appendCards(Math.min(needed, 12));
    }

    function trimLeft() {
      if (cards.length <= 6 || !metrics.length) return;
      const buffer = Math.max(240, shelfWidth * 0.5);
      let removed = 0;
      while (cards.length > 6 && metrics[0].left + metrics[0].width <= target.scrollLeft - buffer) {
        const step = metrics.length > 1 ? metrics[1].left - metrics[0].left : metrics[0].width + gap;
        removed += step;
        cards[0].remove();
        cards.shift();
        metrics.shift();
        for (const metric of metrics) metric.left -= step;
        target.scrollLeft = Math.max(0, target.scrollLeft - step);
      }
      if (removed && waveActive()) updateTilt();
    }

    function resize() {
      measure();
      ensureContent();
    }

    function stopFrame() {
      if (!frame) return;
      cancel(frame);
      frame = 0;
    }

    function sync() {
      target.dataset.autoScroll = !enabled ? "disabled" : canAuto() ? "running" : "paused";
      updateTilt();
      if (canAuto()) {
        if (!frame) {
          lastAt = 0;
          frame = request(loop);
        }
      } else stopFrame();
    }

    function loop(at) {
      frame = 0;
      if (!canAuto()) return;
      const dt = lastAt ? Math.min((at - lastAt) / 1000, 0.5) : 0;
      lastAt = at;
      ensureContent();
      trimLeft();
      const move = SHELF_SPEED * dt;
      if (move > 0) {
        target.scrollLeft += move;
        travel += move;
        if (waveActive()) updateTilt();
      }
      frame = request(loop);
    }

    listen(target, "pointerenter", () => { hovered = true; sync(); });
    listen(target, "pointerleave", () => { hovered = false; sync(); });
    listen(target, "wheel", event => {
      if (!motion.matches && Math.abs(event.deltaX) > Math.abs(event.deltaY)) event.preventDefault();
    }, { passive: false });
    listen(target, "keydown", event => {
      if (!motion.matches && ["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) event.preventDefault();
    });
    listen(target, "scroll", () => {
      if (waveActive()) updateTilt();
      if (motion.matches) {
        ensureContent();
        trimLeft();
      }
    }, { passive: true });
    listen(global, "resize", resize, { passive: true });
    listen(doc, "visibilitychange", sync);
    listen(motion, "change", sync);
    listen(mobileWave, "change", sync);
    if (global.IntersectionObserver) {
      observer = new global.IntersectionObserver(([entry]) => {
        visible = entry.isIntersecting;
        sync();
      });
      observer.observe(target);
    }
    if (global.ResizeObserver) {
      resizeObserver = new global.ResizeObserver(resize);
      resizeObserver.observe(target);
    }
    measure();
    ensureContent();
    sync();

    return {
      sync,
      setEnabled(value) { enabled = value; sync(); },
      destroy() {
        stopFrame();
        observer?.disconnect();
        resizeObserver?.disconnect();
        for (const [node, type, handler, settings] of listeners) node.removeEventListener(type, handler, settings);
      }
    };
  }

  function create({ index, favorites, renderCards, openDetail, announce, esc, preferredSize, saveSize }) {
    const $ = id => document.getElementById(id);
    const route = global.LibraryRoute;
    const search = global.MemeSearch;
    const input = $("searchInput");
    const dialog = $("filterDialog");
    const media = { animated: "动图", static: "静图", unknown: "其他格式" };
    const choices = [...new Set(index.rows.map(row => row.media))];
    let state, result, draft, timer, lastRandom, recovery;
    let composing = false;
    let typing = false;
    const selectedChar = filters => filters.role?.length === 1 && index.roles.get(filters.role[0]);
    const currentSet = () => index.setById.get(state.setId);
    const source = () => state.view === "favorites" ? favorites.rows() : currentSet()?.rows || index.rows;
    // 历史记录只保存一个随机种子，不复制整座图库，也不改变分享链接。
    let browsing, browseSeed;
    let firstRestore = true;
    function browseOrder() {
      if (!browsing) {
        let seed = browseSeed;
        const random = () => {
          seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
          return seed / 4294967296;
        };
        browsing = search.browseRows(index, rows => shuffle(rows, random));
      }
      return browsing;
    }
    const pageState = () => ({ pageSize: state.pageSize, browseSeed });
    let shelfScroller;
    function calculate(filters) {
      const plain = state.view === "library" && !state.query.trim() && !Object.keys(filters).length;
      return search.query(plain ? browseOrder() : source(), state.query, filters);
    }

    function options(filters, counts) {
      const groups = [
        { key: "role", title: "角色", items: [...index.roles].map(([id, char]) => [id, char.meta.name]) },
        { key: "media", title: "图片类型", items: choices.map(id => [id, media[id]]) }
      ];
      for (const dim of index.dimensions) {
        const items = search.facetValues(index, dim, counts, filters[dim.id], state.view !== "library").map(v => [v.id, v.zh]);
        groups.push({ key: dim.id, title: dim.zh, items });
      }
      const char = selectedChar(filters);
      if (char) {
        for (const cat of char.tagIndex.cats) {
          groups.push({ key: "tag:" + cat.key, title: "角色进阶 · " + cat.label, items: cat.items.map(i => [String(i.local), i.label]) });
        }
        const extra = [...char.subs].filter(([id, sub]) => id !== search.mediaOf(sub.meta) || search.mediaOf(sub.meta) === "unknown");
        if (extra.length) groups.push({ key: "sub", title: "分类", items: extra.map(([id, sub]) => [id, sub.meta.name]) });
      }
      return groups;
    }

    function choice(filters, counts, key, value, label, count = true) {
      const on = value === "" ? !filters[key] : !!filters[key]?.includes(value);
      const total = counts[key]?.get(value) || 0;
      // 切换角色会清除其专属标签，此时其他角色的当前计数不能预测切换结果。
      const resetsTags = key === "role" && Object.keys(filters).some(k => k === "sub" || k.startsWith("tag:"));
      const unavailable = value && !on && !total && !resetsTags;
      return '<button class="filter-choice" type="button" data-filter="' + esc(key) + '" data-value="' + esc(value) +
        '" aria-pressed="' + on + '"' + (unavailable ? ' disabled title="当前范围没有' + esc(label) + '"' : "") +
        '><span>' + (on && value ? "✓ " : "") + esc(label) + "</span>" +
        (count && value ? "<small>" + total + "</small>" : "") + "</button>";
    }

    function drawFilters(target, filters, counts) {
      const groups = options(filters, counts);
      const expanded = new Set([...target.querySelectorAll("details[open]")].map(node => node.dataset.key));
      const first = !target.childElementCount;
      target.innerHTML = groups.filter(group => group.items.length).map(({ key, title, items }, i) =>
        '<details data-key="' + esc(key) + '"' + (expanded.has(key) || (first && i < 3) || filters[key] ? " open" : "") +
        "><summary>" + esc(title) + "</summary>" +
        (key === "role" || key === "media" ? choice(filters, counts, key, "", key === "role" ? "全部角色" : "全部") : "") +
        items.map(([id, name]) => choice(filters, counts, key, id, name)).join("") + "</details>"
      ).join("");
    }

    function updateFilter(filters, key, value) {
      const next = { ...filters };
      const values = new Set(next[key] || []);
      if (!value) values.clear();
      else if (values.has(value)) values.delete(value);
      else {
        if (key === "media") values.clear();
        values.add(value);
      }
      if (values.size) next[key] = [...values];
      else delete next[key];
      if (key === "role") {
        for (const k of Object.keys(next)) if (k === "sub" || k.startsWith("tag:")) delete next[k];
      }
      return next;
    }

    function drawConditions() {
      const { filters } = state;
      const groups = options(filters, result.counts);
      const buttons = [];
      for (const [key, values] of Object.entries(filters)) {
        const group = groups.find(g => g.key === key);
        for (const value of values) {
          const label = group?.items.find(([id]) => id === value)?.[1] || value;
          buttons.push('<button class="remove-filter" data-filter="' + esc(key) + '" data-value="' + esc(value) +
            '" aria-label="移除' + esc(label) + '">' + esc(label) + ' ×</button>');
        }
      }
      $("conditions").innerHTML = buttons.join("") + (buttons.length > 1 ?
        '<button class="btn btn-ghost" id="clearFilters">全部清除</button>' : "");
      $("openFilters").textContent = "筛选" + (buttons.length ? " (" + buttons.length + ")" : "");
      $("allResults").hidden = state.view === "library" || !state.query.trim() || !result.rows.length;
    }

    function drawScope() {
      const set = currentSet();
      const char = selectedChar(state.filters);
      let html = "";
      if (set) {
        const key = "group:" + set.id;
        const groups = [...new Set(set.rows.flatMap(row => row.facets[key] || []))];
        const sets = [...index.setById.values()];
        const next = sets[(sets.indexOf(set) + 1) % sets.length];
        html = '<nav class="scope-heading" aria-label="专题导航"><a class="btn btn-secondary" href="#discover">← 全部专题</a>' +
          (sets.length > 1 ? '<a class="btn btn-secondary" href="#set/' + esc(next.id) + '" aria-label="下一套：' + esc(next.title) + '">下一套 →</a>' : '') +
          '</nav><h2>' + esc(set.title) + ' <small>' + set.rows.length + ' 张</small></h2>' +
          (set.description ? "<p>" + esc(set.description) + "</p>" : "") +
          groups.map(value => choice(state.filters, result.counts, key, value, value)).join("");
      } else if (state.view === "favorites") {
        html = '<div class="favorite-heading"><div><h2>我的收藏</h2><p>只保存在此浏览器。导出文件可在另一台设备导入。</p></div>' +
          '<div class="favorite-actions">' +
          (favorites.rows().length || favorites.missing() ? '<button class="btn btn-secondary" id="exportFavorites">导出备份</button> ' : '') +
          '<button class="btn btn-secondary" id="importFavorites">导入备份</button></div></div>' +
          (favorites.missing() ? '<p class="favorite-missing" role="status">' + favorites.missing() + ' 张收藏暂时无法匹配到图库图片。</p>' : '');
      } else if (char && !state.query) {
        html = '<strong>' + esc(char.meta.name) + '</strong> ' + esc(char.meta.desc || "");
      }
      $("scope").innerHTML = html;
      const links = $("matchedSets");
      if (state.view === "library" && state.query.trim() && result.rows.length <= 100) {
        const ids = new Set(result.rows.flatMap(row => row.sets));
        links.innerHTML = [...ids].slice(0, 3).map(id => {
          const collection = index.setById.get(id);
          return '<a href="#set/' + esc(id) + '">' + preview(coverOf(collection)) +
            '<span>' + esc(collection.title) + '</span><small>专题 · ' + collection.rows.length + ' 张 →</small></a>';
        }).join("");
      } else links.innerHTML = "";
      input.placeholder = set ? "搜这一套" : state.view === "favorites" ? "在收藏里找" : "搜表情、角色或动作";
      input.ariaLabel = set ? "搜索当前专题" : state.view === "favorites" ? "搜索收藏" : "搜索表情";
      $("quick").innerHTML = result.rows.length < 2 ? "" : index.dimensions.flatMap(dim => search.facetValues(index, dim, result.counts, state.filters[dim.id], state.view !== "library")
        .filter(v => v.quick && (result.counts[dim.id]?.get(v.id) || state.filters[dim.id]?.includes(v.id)))
        .map(v => choice(state.filters, result.counts, dim.id, v.id, v.zh, false))).join("");
    }

    function drawEmpty() {
      const empty = $("emptyState");
      empty.hidden = result.rows.length > 0;
      if (empty.hidden) return;
      const noFavorites = state.view === "favorites" && !favorites.rows().length;
      empty.querySelector("h3").textContent = noFavorites ? (favorites.missing() ? "暂时无法显示收藏" : "还没有收藏") : "没找到匹配的表情";
      const message = empty.querySelector("p");
      message.textContent = noFavorites ? "点亮表情上的星星，就能收藏它。" : "换个短词，试试图里的动作或物件。";
      empty.classList.toggle("empty-favorites", noFavorites);
      $("emptyContribute").hidden = noFavorites;
      if (noFavorites && favorites.warning()) message.textContent = favorites.warning();
      if (noFavorites) {
        recovery = { view: "library", filters: {}, query: "" };
        $("emptyReset").textContent = "去找表情";
        return;
      }
      recovery = { view: "library", setId: undefined, filters: {}, query: "" };
      $("emptyReset").textContent = "浏览全部表情";
      for (const key of new Set(["media", "role", ...Object.keys(state.filters)])) {
        if (!state.filters[key]) continue;
        const filters = updateFilter(state.filters, key, "");
        // 解除角色还会清掉角色专属的分类和标签，其余情况复用查询时的计数。
        const local = key === "role" && Object.keys(state.filters).some(k => k === "sub" || k.startsWith("tag:"));
        const count = local ? calculate(filters).rows.length : result.relaxed[key];
        if (!count) continue;
        const label = key === "media" && result.counts.media?.size === 1
          ? media[result.counts.media.keys().next().value] : key === "role" && !local ? "其他角色" : "";
        message.textContent = (label ? label + "里有 " : "放宽筛选后有 ") + count + " 张。";
        $("emptyReset").textContent = label ? "查看" + label : "放宽筛选";
        $("emptyContribute").hidden = true;
        recovery = { filters };
        return;
      }
      const total = state.view === "library" ? result.textMatches : search.query(index.rows, state.query).rows.length;
      if (total) {
        $("emptyContribute").hidden = true;
        message.textContent = "全库里有 " + total + " 张。";
        $("emptyReset").textContent = "搜全库";
        recovery.query = state.query;
      }
    }

    function preview(row) {
      const { item, charMeta, subId } = row;
      const url = global.GhImg.preview(item.url, charMeta.id, subId) || item.url;
      const legacy = global.GhImg.previewLegacy(item.url, charMeta.id, subId);
      return '<img loading="lazy" decoding="async" alt="" src="' + esc(url) + '"' +
        (legacy ? ' data-preview-legacy="' + esc(legacy) + '"' : "") + '>';
    }

    function loadCovers(target) {
      target.addEventListener("error", event => {
        if (event.target.tagName === "IMG" && !global.GhImg.advance(event.target)) event.target.remove();
      }, true);
      global.GhImg.decorate(target.querySelectorAll("img"));
    }

    function coverOf(set) {
      return set.rows.find(row => row.item.id === set.cover) || set.rows[0];
    }

    function setCard(set, position) {
      const cover = coverOf(set);
      const rest = set.rows.filter(row => row !== cover);
      const sample = [cover];
      if (rest.length) sample.push(rest[0]);
      if (rest.length > 1) sample.push(rest[Math.floor(rest.length / 2)]);
      const type = set.kind === "series" ? "系列" : "特辑";
      return '<a class="set-cover" href="#set/' + esc(set.id) + '" aria-label="打开' + esc(type + '：' + set.title + '，共 ' + set.rows.length + ' 张表情') + '">' +
        '<div class="set-prints" data-size="' + sample.length + '">' + sample.map(preview).join("") +
        '<span>' + type + ' / ' + String(position + 1).padStart(2, "0") + '</span></div>' +
        '<div class="set-name"><strong>' + esc(set.title) + '</strong><span>' + set.rows.length.toLocaleString("zh-CN") + ' 张</span></div>' +
        (set.description ? '<p>' + esc(set.description) + '</p>' : '') + '</a>';
    }

    function frontPage() {
      const target = $("frontShelf");
      const sets = [...index.setById.values()];
      if (!sets.length || !target) return;
      if (target.childElementCount) {
        shelfScroller?.setEnabled(document.documentElement.dataset.view === "portal");
        return;
      }
      if (document.documentElement.dataset.view !== "portal") return;
      target.innerHTML = "";
      $("frontPage").hidden = false;
      loadCovers(target);
      shelfScroller = createShelfScroller(target, {
        sets,
        createCard(set) {
          const card = document.createElement("a");
          card.className = "front-print";
          card.href = "#set/" + set.id;
          card.innerHTML = preview(coverOf(set)) + "<strong>" + esc(set.title) + "</strong>";
          return card;
        },
        onAppend(card) { global.GhImg.decorate(card.querySelector("img")); }
      });
    }

    function discover() {
      const target = $("discover");
      if (target.childElementCount) return;
      const sets = shuffle([...index.setById.values()]);
      const series = sets.filter(set => set.kind === "series");
      const collections = sets.filter(set => set.kind === "collection");
      const roleSamples = new Map();
      for (const row of index.rows) {
        const id = row.charMeta.id;
        if (!roleSamples.has(id)) roleSamples.set(id, []);
        const samples = roleSamples.get(id);
        if (samples.length < 3) samples.push(row);
      }
      const cards = [...index.roles.values()].filter(({ total }) => total).map(({ meta, total }) =>
        '<a class="role-cover" href="#/' + esc(meta.id) + '" aria-label="浏览' + esc(meta.name + '，共 ' + total.toLocaleString("zh-CN") + ' 张表情') + '">' +
        '<div class="sample-strip">' + roleSamples.get(meta.id).map(preview).join("") + '</div>' +
        '<div class="role-name"><strong>' + esc(meta.name) + '</strong><span>' + total.toLocaleString("zh-CN") + ' 张</span></div>' +
        '<p>' + esc(meta.desc || "") + '</p></a>');
      const setSection = (title, id, items) => items.length ?
        '<section class="discover-section" aria-labelledby="' + id + '"><h2 tabindex="-1" id="' + id + '">' + title + '</h2>' +
        '<div class="set-list">' + items.map(setCard).join("") + '</div></section>' : '';
      const jump = (id, title, count) => count ?
        '<button type="button" aria-controls="' + id + '">' + title + ' <small>' + count + '</small></button>' : '';
      target.innerHTML = '<div class="section-line"><h1 tabindex="-1">专题</h1>' +
        (sets.length ? '<button type="button" id="randomSet">随机逛一套 ↗</button>' : '') + '</div>' +
        '<nav class="discover-jumps" aria-label="跳到专题分区">' +
        jump("discoverSeries", "系列", series.length) + jump("discoverCollections", "精选特辑", collections.length) +
        jump("discoverRoles", "角色图鉴", cards.length) + '</nav>' +
        setSection("系列", "discoverSeries", series) +
        setSection("精选特辑", "discoverCollections", collections) +
        '<section class="discover-section" aria-labelledby="discoverRoles"><h2 tabindex="-1" id="discoverRoles">角色图鉴</h2>' +
        '<div class="role-list">' + cards.join("") + '</div></section>';
      target.addEventListener("click", event => {
        const button = event.target.closest(".discover-jumps button");
        if (button) {
          const heading = $(button.getAttribute("aria-controls"));
          heading.focus({ preventScroll: true });
          heading.scrollIntoView({ block: "start", behavior: "instant" });
        }
        const card = event.target.closest(".set-cover, .role-cover");
        if (card && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
          history.replaceState({ ...history.state, discoverCard: card.hash, scroll: global.scrollY }, "", location.href);
        }
      });
      if (sets.length) $("randomSet").onclick = () => {
        location.hash = "#set/" + sets[Math.floor(Math.random() * sets.length)].id;
      };
      loadCovers(target);
    }

    function markNavigation(view) {
      const target = view === "set" ? "#discover" : "#" + view;
      document.querySelectorAll(".header-nav a, .mobile-nav a, .library-bottom a").forEach(link => {
        if (link.hash === target) link.setAttribute("aria-current", "page");
        else link.removeAttribute("aria-current");
      });
    }

    function render(append = false) {
      if (!state) return;
      const finding = state.view === "discover";
      $("discover").hidden = !finding;
      $("results").hidden = finding;
      $("main").classList.toggle("discovering", finding);
      markNavigation(state.view);
      if (finding) { result = null; discover(); return; }
      const emptyCollection = state.view === "favorites" && !favorites.rows().length && !state.query && !Object.keys(state.filters).length;
      $("searchBar").hidden = emptyCollection;
      $("resultToolbar").hidden = emptyCollection;
      if (!append) result = calculate(state.filters);
      const page = search.page(result.rows, state.page, state.pageSize);
      state.page = page.number;
      const batches = Math.min(state.batches || 1, page.pages - page.number + 1, Math.floor(128 / state.pageSize));
      state.batches = batches;
      if (batches > 1) {
        page.items = result.rows.slice(page.start, page.start + batches * state.pageSize);
        if (append) page.appendFrom = (batches - 1) * state.pageSize;
      }
      const remaining = result.rows.length - page.start - page.items.length;
      const more = $("moreMemes");
      more.hidden = remaining <= 0 || batches >= 8 || (batches + 1) * state.pageSize > 128;
      more.textContent = "再看 " + Math.min(remaining, state.pageSize) + " 张 ↓";

      $("subTabs").innerHTML = ["", ...choices].map(value =>
        choice(state.filters, result.counts, "media", value, media[value] || "全部", false)).join("");
      drawConditions();
      const relatedCount = result.rows.length - result.directCount;
      page.directCount = result.directCount;
      $("resultCount").innerHTML = relatedCount
        ? result.directCount + " 直接 · " + relatedCount + " 相关"
        : result.rows.length.toLocaleString("zh-CN") + " 张<span>表情</span>";
      drawScope();
      $("randomBtn").hidden = result.rows.length < 2;
      drawEmpty();
      renderCards(page, result.rows.length, state.pageSize);
    }

    function change(patch, edit = false, replace = false) {
      if (!state || location.hash.startsWith("#m/")) return;
      clearTimeout(timer);
      const priorQuery = state.query;
      Object.assign(state, { page: 1, batches: 1, query: input.value }, patch);
      input.value = state.query;
      render();
      const hash = route.format(state);
      if (location.hash !== hash) {
        history[replace || (typing && edit) ? "replaceState" : "pushState"](pageState(), "", hash);
      }
      typing = edit;
      if (patch.view === "library") document.title = "奶-hub 表情库";
      if (state.query !== priorQuery || patch.view) global.scrollTo({ top: 0, behavior: "instant" });
    }

    // 抽屉和详情各占一个历史位置。先结算输入，避免延迟查询覆盖下一层的地址。
    function finishInput() {
      clearTimeout(timer);
      if (state && !composing && input.value !== state.query) change({}, true);
      typing = false;
    }

    function leave() {
      markNavigation(document.documentElement.dataset.view);
      clearTimeout(timer);
      composing = false;
      state = null;
      result = null;
      if (document.documentElement.dataset.view !== "portal") shelfScroller?.setEnabled(false);
    }

    function restore(hash, size = history.state?.pageSize) {
      clearTimeout(timer);
      composing = false;
      typing = false;
      state = route.parse(hash, index, route.sizes.includes(size) ? size : preferredSize);
      const saved = history.state?.fromLibrary || history.state;
      const newVisit = firstRestore && state.view === "library" && !state.query && !Object.keys(state.filters).length &&
        state.page === 1 && !(state.batches > 1) && !location.hash.startsWith("#m/") &&
        global.performance?.getEntriesByType?.("navigation")[0]?.type === "reload";
      firstRestore = false;
      const seed = !newVisit && Number.isInteger(saved?.browseSeed) ? saved.browseSeed : Math.floor(Math.random() * 4294967296);
      if (seed !== browseSeed) browsing = null;
      browseSeed = seed;
      const requested = state.page;
      const requestedBatches = state.batches || 1;
      if (state.invalid) announce("链接中的部分条件已失效，已显示可用内容");
      input.value = state.query;
      render();
      if (state.view !== "discover" && (state.invalid || state.page !== requested || state.batches !== requestedBatches) && !location.hash.startsWith("#m/")) {
        history.replaceState(pageState(), "", route.format(state));
      } else if (!location.hash.startsWith("#m/") && !history.state?.drawer &&
        (history.state?.pageSize !== state.pageSize || history.state?.browseSeed !== browseSeed)) {
        history.replaceState({ ...history.state, ...pageState() }, "", location.href);
      }
    }

    function goToPage(target) {
      const page = target === "next" ? state.page + state.batches : target === "prev" ? state.page - 1 : Number(target);
      if (!Number.isInteger(page) || page === state.page) return;
      change({ page });
      global.scrollTo(0, 0);
      $("resultCount").focus({ preventScroll: true });
    }

    function drawDraft() {
      const preview = calculate(draft);
      drawFilters($("draftFilters"), draft, preview.counts);
      $("applyDraft").textContent = preview.rows.length ? "查看 " + preview.rows.length.toLocaleString("zh-CN") + " 张表情" : "没有匹配的表情";
      $("applyDraft").disabled = !preview.rows.length;
      $("resetDraft").disabled = !Object.keys(draft).length;
    }

    function closeDrawer(apply) {
      if (!dialog.open) return;
      dialog.close();
      if (history.state?.drawer) {
        const changed = route.format({ ...state, filters: draft }) !== route.format(state);
        if (apply && changed) change({ filters: draft }, false, true);
        else history.back();
      }
    }

    $("matchedSets").addEventListener("error", event => {
      if (event.target.tagName === "IMG") event.target.remove();
    }, true);
    function showDrawer() {
      draft = { ...state.filters };
      drawDraft();
      $("draftFilters").scrollTop = 0;
      dialog.showModal();
    }
    $("openFilters").onclick = () => {
      finishInput();
      history.pushState({ ...pageState(), drawer: true }, "", location.href);
      showDrawer();
    };
    $("closeFilters").onclick = () => closeDrawer(false);
    $("applyDraft").onclick = () => closeDrawer(true);
    $("resetDraft").onclick = () => {
      draft = {};
      drawDraft();
      $("draftFilters").scrollTop = 0;
    };
    dialog.oncancel = event => { event.preventDefault(); closeDrawer(false); };
    global.addEventListener("popstate", () => {
      if (dialog.open) dialog.close();
      else if (history.state?.drawer && state) showDrawer();
    });

    function filterClick(event) {
      const button = event.target.closest("[data-filter]");
      if (!button) return;
      const { filter, value } = button.dataset;
      const parent = button.closest("#draftFilters,#subTabs,#quick,#conditions,#scope");
      if (dialog.open) {
        draft = updateFilter(draft, filter, value);
        drawDraft();
      } else {
        change({ filters: updateFilter(state.filters, filter, value) });
      }
      const replacement = [...parent.querySelectorAll("[data-filter]")].find(node =>
        node.dataset.filter === filter && node.dataset.value === value);
      (replacement || $("resultCount")).focus({ preventScroll: true });
    }
    $("main").addEventListener("click", filterClick);
    dialog.addEventListener("click", filterClick);
    $("main").addEventListener("click", event => {
      if (event.target.id === "clearFilters") {
        change({ filters: {} });
        $("resultCount").focus({ preventScroll: true });
      }
    });
    $("emptyReset").onclick = () => {
      change(recovery);
      $("resultCount").focus({ preventScroll: true });
      global.scrollTo(0, 0);
    };
    $("allResults").onclick = () => {
      change({ view: "library", setId: undefined, filters: {} });
      input.focus();
    };
    $("searchForm").onsubmit = event => {
      event.preventDefault();
      if (!composing) { change({}, true); typing = false; global.scrollTo(0, 0); }
    };
    input.addEventListener("compositionstart", () => { composing = true; clearTimeout(timer); });
    input.addEventListener("compositionend", () => { composing = false; scheduleSearch(); });
    function scheduleSearch() {
      clearTimeout(timer);
      if (!composing) timer = setTimeout(() => {
        if (!dialog.open && state && input.value !== state.query) change({}, true);
      }, 140);
    }
    input.addEventListener("input", event => {
      if (!event.isComposing) scheduleSearch();
    });
    input.onkeydown = event => {
      if (event.key === "Escape" && !event.isComposing && !composing) {
        event.preventDefault();
        change({ query: "" });
      }
    };
    $("moreMemes").onclick = event => {
      if (!state || $("moreMemes").hidden) return;
      if (input.value !== state.query) { finishInput(); return; }
      const slot = state.batches * state.pageSize;
      state.batches++;
      render(true);
      typing = false;
      history.replaceState(pageState(), "", route.format(state));
      const first = $("grid").children[slot];
      if (first && (event.detail === 0 || $("moreMemes").hidden)) first.querySelector(".card-open").focus({ preventScroll: true });
    };
    $("pagerBottom").onclick = event => {
      const btn = event.target.closest("[data-page]");
      if (btn && !btn.disabled) goToPage(btn.dataset.page);
    };
    $("pagerBottom").onchange = event => {
      const size = Number(event.target.value);
      if (!route.sizes.includes(size)) return;
      preferredSize = size;
      saveSize(size);
      change({ pageSize: size });
      global.scrollTo(0, 0);
    };
    $("randomBtn").onclick = () => {
      finishInput();
      const rows = result.rows;
      if (!rows.length) return;
      const previous = rows.indexOf(lastRandom);
      const skip = rows.length > 1 && previous !== -1;
      let i = Math.floor(Math.random() * (rows.length - Number(skip)));
      if (skip && i >= previous) i++;
      lastRandom = rows[i];
      openDetail(lastRandom, $("randomBtn"));
    };
    return {
      restore, leave, render, finishInput, frontPage,
      currentChar: () => state && selectedChar(state.filters),
      rows: () => result?.rows || [],
      page: () => state?.page,
      isFavorites: () => state?.view === "favorites",
      refresh: () => {
        if (!state || state.view === "discover") return;
        const before = state.page;
        render();
        if (dialog.open) drawDraft();
        else if (before !== state.page && !location.hash.startsWith("#m/")) {
          history.replaceState(pageState(), "", route.format(state));
        }
      }
    };
  }

  global.NaiLibrary = { create, shuffle, createSetStream, createShelfScroller };
})(window);
