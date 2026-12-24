(function (global) {
  "use strict";
  const sizes = [4, 8, 16, 32, 64];

  function entry(hash, hostname) {
    if (!hash || hash === "#/") return hostname === "emojis.nai-hub.com" ? "library" : "portal";
    return hash === "#contribute" ? "contribute" : "library";
  }

  function parse(hash, index, preferred = 16) {
    const [path, query] = hash.slice(1).split(/\?(.*)/);
    const params = new URLSearchParams(query);
    const page = Number(params.get("page"));
    const size = Number(params.get("size"));
    const filters = {};
    const result = {
      view: "library", query: params.get("q") || "", filters, invalid: false,
      page: Number.isSafeInteger(page) && page > 0 ? page : 1,
      pageSize: sizes.includes(size) ? size : preferred
    };
    if (path === "favorites" || path === "discover") result.view = path;
    if (path === "discover" && ["series", "collection"].includes(params.get("kind"))) result.kind = params.get("kind");
    if (path === "favorites" && ["sets", "images"].includes(params.get("tab"))) result.tab = params.get("tab");
    const batches = Number(params.get("batches"));
    if (Number.isInteger(batches) && batches > 1 && batches <= 8) result.batches = batches;
    if (path.startsWith("set/")) {
      const setId = path.slice(4);
      if (index.setById.has(setId)) {
        result.view = "set";
        result.setId = setId;
      } else result.invalid = true;
    }
    if (path.startsWith("/") && path !== "/") {
      const [, role, sub] = path.split("/");
      params.set("role", role);
      if (sub) params.set("sub", sub);
    }
    function add(key, value, valid) {
      if (!valid) { result.invalid = true; return; }
      const list = filters[key] || (filters[key] = []);
      if (!list.includes(value)) list.push(value);
    }
    for (const id of params.getAll("role")) add("role", id, index.roles.has(id));
    const char = filters.role?.length === 1 && index.roles.get(filters.role[0]);
    for (const subId of params.getAll("sub")) {
      const sub = char && char.subs.get(subId);
      if (!sub) { result.invalid = true; continue; }
      const media = global.MemeSearch.mediaOf(sub.meta);
      if (media === "unknown" || subId !== media) add("sub", subId, true);
      else add("media", media, true);
    }
    for (const media of params.getAll("media")) add("media", media, ["static", "animated", "unknown"].includes(media));
    for (const value of params.getAll("tag")) {
      const dot = value.lastIndexOf(".");
      const key = value.slice(0, dot);
      const local = value.slice(dot + 1);
      const cat = char && char.tagIndex.cats.find(cat => cat.key === key);
      add("tag:" + key, local, dot > 0 && cat && cat.items.some(i => String(i.local) === local));
    }
    for (const [key, values] of index.terms) {
      for (const value of params.getAll(key)) add(key, value, values.has(value));
    }
    if (result.setId) {
      const key = "group:" + result.setId;
      for (const value of params.getAll("group")) {
        add(key, value, index.setById.get(result.setId).rows.some(row => row.facets[key]?.includes(value)));
      }
    }
    return result;
  }

  function format(state) {
    const path = state.view === "set" ? "set/" + state.setId : state.view;
    const params = new URLSearchParams();
    if (state.view === "favorites" && state.tab) params.set("tab", state.tab);
    if (state.query) params.set("q", state.query);
    if (state.view === "discover" && state.kind) params.set("kind", state.kind);
    for (const key of Object.keys(state.filters).sort()) {
      for (const value of [...state.filters[key]].sort()) {
        if (key.startsWith("tag:")) params.append("tag", key.slice(4) + "." + value);
        else params.append(key.startsWith("group:") ? "group" : key, value);
      }
    }
    if (state.page > 1) params.set("page", state.page);
    if (state.batches > 1) params.set("batches", state.batches);
    if (state.pageSize !== 16) params.set("size", state.pageSize);
    const query = params.toString();
    return "#" + path + (query ? "?" + query : "");
  }

  function tagLinks(row, index, pageSize) {
    const links = new Map();
    const role = [row.charMeta.id];
    const info = row.item.info || {};
    function add(label, filters, query = "") {
      if (!label || links.has(label)) return;
      links.set(label, format({ view: "library", filters, query, pageSize }));
    }
    add(row.charMeta.name, { role });
    for (const [key, terms] of index.terms) {
      for (const id of info[key] || []) add(terms.get(id)?.zh, { [key]: [id] });
    }
    for (const word of [...(info.aliases || []), ...(info.keywords || [])]) add(word, {}, word);
    // 旧标签只在所属角色和维度内有效，链接使用该维度的局部编号。
    for (const id of row.tags) {
      const tag = row.tagIndex.byFlat.get(id);
      if (tag) add(tag.label, { role, ["tag:" + tag.cat]: [String(tag.local)] });
    }
    return links;
  }

  global.LibraryRoute = { entry, parse, format, sizes, tagLinks };
})(typeof window !== "undefined" ? window : globalThis);
