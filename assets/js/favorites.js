(function (root) {
  "use strict";

  var KEY = "nai-favorites-v2";
  var LEGACY_KEY = "nai-favorites";
  var MAX_TEXT_LENGTH = 10 * 1024 * 1024;
  var MAX_ITEMS = 10000;
  var ENTRY_ID = /^m-[0-9a-f]{24}$/;

  function safeCanonical(canonical, url) {
    if (typeof url !== "string" || !url.trim()) return null;
    try {
      var result = canonical(url);
      return typeof result === "string" && result.trim() ? result : null;
    } catch (err) {
      return null;
    }
  }

  function create(storage, rows, canonical) {
    var sourceRows = Array.isArray(rows) ? rows : [];
    var records = [];
    var warningText = "";
    var undoRecord = null;
    var undoIndex = -1;
    var storageFailed = false;
    var storageBlocked = false;
    var sawV2 = false;
    var lastStorageRaw;
    var pendingChanges = [];
    var rowById = new Map();
    var rowsByUrl;

    function rowUrl(row) {
      return row && row.item ? safeCanonical(canonical, row.item.url) : null;
    }

    function rowId(row) {
      return row && row.item && typeof row.item.id === "string" && row.item.id.trim()
        ? row.item.id
        : null;
    }

    function keyForRow(row) {
      var id = rowId(row);
      if (id) return "id:" + id;
      var url = rowUrl(row);
      return url ? "url:" + url : null;
    }

    function keyForRecord(record) {
      if (record && typeof record.id === "string" && record.id) return "id:" + record.id;
      var url = record && safeCanonical(canonical, record.url);
      return url ? "url:" + url : null;
    }

    // 仅没有持久 ID 的旧收藏需要按来源反查，普通访客不用解析全库 URL。
    function indexUrls() {
      rowsByUrl = new Map();
      sourceRows.forEach(function (row) {
        var url = rowUrl(row);
        if (url) {
          var matches = rowsByUrl.get(url) || [];
          matches.push(row);
          rowsByUrl.set(url, matches);
        }
      });
    }

    function matchRecord(record) {
      if (record && typeof record.id === "string" && record.id) {
        return rowById.get(record.id) || null;
      }
      var url = record && safeCanonical(canonical, record.url);
      if (url && !rowsByUrl) indexUrls();
      var matches = url && rowsByUrl.get(url);
      return matches && matches.length === 1 ? matches[0] : null;
    }

    function normalizedRecord(record, row) {
      var item = row && row.item;
      var id = row ? rowId(row) : (record && typeof record.id === "string" ? record.id : null);
      var url = row ? rowUrl(row) : safeCanonical(canonical, record && record.url);
      var result = {};
      if (id) result.id = id;
      if (url) result.url = url;
      if (record && typeof record.savedAt === "string" && record.savedAt) result.savedAt = record.savedAt;
      if (item && typeof item.title === "string") result.title = item.title;
      else if (record && typeof record.title === "string") result.title = record.title;
      return result;
    }

    function parseV2(value) {
      if (!value || typeof value !== "object" || Array.isArray(value) || value.version !== 2 || !Array.isArray(value.items)) {
        return null;
      }
      if (value.items.length > MAX_ITEMS) return null;
      var valid = [];
      for (var i = 0; i < value.items.length; i += 1) {
        var item = value.items[i];
        if (!item || typeof item !== "object" || Array.isArray(item)) return null;
        var id = typeof item.id === "string" && item.id.trim() ? item.id : null;
        var hasUrl = typeof item.url === "string" && item.url.trim();
        var url = hasUrl ? safeCanonical(canonical, item.url) : null;
        if ((id && !ENTRY_ID.test(id)) || (hasUrl && !url) || (!id && !url) ||
            (item.savedAt !== undefined && typeof item.savedAt !== "string") ||
            (item.title !== undefined && typeof item.title !== "string")) return null;
        valid.push(normalizedRecord({ id: id, url: url, savedAt: item.savedAt, title: item.title }, matchRecord({ id: id, url: url })));
      }
      return valid;
    }

    function parseLegacy(value) {
      if (!Array.isArray(value)) return null;
      if (value.length > MAX_ITEMS) return null;
      var valid = [];
      value.forEach(function (item) {
        if (!item || typeof item !== "object" || typeof item.url !== "string" || !item.url.trim()) return;
        var url = safeCanonical(canonical, item.url);
        if (!url) return;
        var row = matchRecord({ url: url });
        valid.push(normalizedRecord({ url: url, title: item.title }, row));
      });
      return valid;
    }

    function deduplicate(input) {
      var seen = new Set();
      return input.filter(function (record) {
        var key = keyForRecord(record);
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    }

    function setWarning(message) {
      warningText = message || "";
    }

    function persist() {
      if (storageBlocked) {
        storageFailed = true;
        setWarning("收藏数据格式无法识别；原有内容已保留，本次变更只在当前页面有效。可导出备份。");
        return false;
      }
      if (!storage || typeof storage.setItem !== "function") {
        storageFailed = true;
        setWarning("无法保存到本机存储；本次收藏暂留在当前页面。可导出收藏备份。");
        return false;
      }
      var serialized;
      try {
        serialized = JSON.stringify({ version: 2, items: records });
        storage.setItem(KEY, serialized);
        if (typeof storage.getItem === "function" && storage.getItem(KEY) !== serialized) throw new Error("read-back mismatch");
        lastStorageRaw = serialized;
        sawV2 = true;
        pendingChanges = [];
        storageFailed = false;
        setWarning(records.some(function (record) { return !matchRecord(record); })
          ? "有收藏暂时无法匹配当前图片，已保留为待处理记录。"
          : "");
        return true;
      } catch (err) {
        storageFailed = true;
        setWarning("保存收藏失败；原有存储已保留，本次变更暂留在当前页面。可导出收藏备份。");
        return false;
      }
    }

    function load() {
      if (!storage || typeof storage.getItem !== "function") {
        if (!records.length) setWarning("浏览器存储不可用；收藏只保留在当前页面。可导出收藏备份。");
        return records;
      }
      var raw;
      try {
        raw = storage.getItem(KEY);
      } catch (err) {
        setWarning("读取收藏失败；原有存储未修改，当前页面保留现有收藏。可导出收藏备份。");
        return records;
      }
      if (raw !== null && raw !== undefined) {
        if (raw === lastStorageRaw && !storageBlocked) {
          if (storageFailed && pendingChanges.length) persist();
          return records;
        }
        try {
          var parsed = parseV2(JSON.parse(raw));
          if (parsed) {
            records = deduplicate(parsed);
            pendingChanges.forEach(applyPendingChange);
            storageFailed = false;
            storageBlocked = false;
            sawV2 = true;
            lastStorageRaw = raw;
            setWarning(records.some(function (record) { return !matchRecord(record); })
              ? "有收藏暂时无法匹配当前图片，已保留为待处理记录。"
              : "");
            if (pendingChanges.length) persist();
            return records;
          }
        } catch (err) {
          storageBlocked = true;
          setWarning("收藏数据无法读取；原有内容已保留，可导出备份后再处理。");
          return records;
        }
        storageBlocked = true;
        setWarning("收藏数据格式无法识别；原有内容已保留，可导出备份后再处理。");
        return records;
      }

      if (storageBlocked) {
        storageBlocked = false;
      }
      if (sawV2) {
        records = [];
        lastStorageRaw = null;
        pendingChanges.forEach(applyPendingChange);
        if (pendingChanges.length) persist();
        return records;
      }

      var oldRaw;
      try {
        oldRaw = storage.getItem(LEGACY_KEY);
      } catch (err) {
        setWarning("读取旧收藏失败；原有内容未修改。");
        return records;
      }
      if (oldRaw) {
        try {
          var migrated = parseLegacy(JSON.parse(oldRaw));
          if (migrated) {
            records = deduplicate(migrated);
            pendingChanges.forEach(applyPendingChange);
            persist();
            if (!storageFailed && !records.some(function (record) { return matchRecord(record); })) {
              setWarning(records.length ? "有旧收藏暂时无法匹配当前图片，已保留待处理记录。" : "");
            }
          } else {
            setWarning("旧收藏格式无法识别；原有内容已保留。");
          }
        } catch (err) {
          setWarning("旧收藏数据无法读取；原有内容已保留。");
        }
      } else {
        records = [];
        lastStorageRaw = null;
        pendingChanges.forEach(applyPendingChange);
        if (pendingChanges.length) persist();
      }
      return records;
    }

    function applyPendingChange(change) {
      var index = records.findIndex(function (record) { return keyForRecord(record) === change.key; });
      if (change.record) {
        if (index >= 0) records[index] = change.record;
        else records.splice(Math.max(0, Math.min(change.index, records.length)), 0, change.record);
      } else if (index >= 0) {
        records.splice(index, 1);
      }
    }

    function rowsNow() {
      return records.map(matchRecord).filter(Boolean);
    }

    function missingNow() {
      return records.filter(function (record) { return !matchRecord(record); }).length;
    }

    function ensureLatest() {
      if (!storage || typeof storage.getItem !== "function") return;
      try {
        var raw = storage.getItem(KEY);
        if (raw === lastStorageRaw && !storageBlocked) {
          if (storageFailed && pendingChanges.length) persist();
          return;
        }
        if (raw === null || raw === undefined) {
          load();
          return;
        }
        var parsed = parseV2(JSON.parse(raw));
        if (parsed) {
          records = deduplicate(parsed);
          pendingChanges.forEach(applyPendingChange);
          lastStorageRaw = raw;
          storageFailed = false;
          storageBlocked = false;
          sawV2 = true;
          if (pendingChanges.length) persist();
        } else {
          storageBlocked = true;
          setWarning("收藏数据格式无法识别；原有内容已保留，可导出备份后再处理。");
        }
      } catch (err) {
        storageBlocked = true;
        setWarning("收藏数据无法读取；原有内容已保留，可导出备份后再处理。");
        // Keep the in-memory set when another tab's storage is unreadable.
      }
    }

    sourceRows.forEach(function (row) {
      var id = rowId(row);
      if (id && !rowById.has(id)) rowById.set(id, row);
    });
    load();

    var api = {
      has: function (row) {
        var key = keyForRow(row);
        return !!key && records.some(function (record) { return keyForRecord(record) === key || matchRecord(record) === row; });
      },
      toggle: function (row) {
        ensureLatest();
        var key = keyForRow(row);
        if (!key) {
          setWarning("这张图片没有可用的稳定 ID 或来源地址，无法收藏。");
          return false;
        }
        var index = records.findIndex(function (record) { return keyForRecord(record) === key || matchRecord(record) === row; });
        if (index >= 0) {
          undoRecord = records[index];
          undoIndex = index;
          pendingChanges.push({ key: key, record: null, index: index });
          records.splice(index, 1);
          persist();
          return false;
        }
        if (records.length >= MAX_ITEMS) {
          setWarning("收藏数量已达上限；请先导出备份或移除部分收藏。");
          return false;
        }
        records.push(normalizedRecord({}, row));
        pendingChanges.push({ key: key, record: records[records.length - 1], index: records.length - 1 });
        persist();
        return true;
      },
      reload: function () { return load(); },
      rows: rowsNow,
      missing: missingNow,
      warning: function () { return warningText; },
      exportText: function () {
        return JSON.stringify({ version: 2, items: records.map(function (record) { return normalizedRecord(record, matchRecord(record)); }) }, null, 2);
      },
      preview: function (text) {
        var parsed = null;
        var invalid = 0;
        var inputItems = null;
        var candidates = [];
        var added = 0;
        var duplicate = 0;
        var unknown = 0;
        var seen = new Set();
        var existingKeys = new Set(records.map(keyForRecord).filter(Boolean));
        if (typeof text !== "string" || text.length > MAX_TEXT_LENGTH) {
          invalid = 1;
        } else {
          try { parsed = JSON.parse(text); } catch (err) { invalid = 1; }
          if (!invalid) {
            inputItems = Array.isArray(parsed) ? parsed : (parsed && parsed.version === 2 && Array.isArray(parsed.items) ? parsed.items : null);
            if (!inputItems || inputItems.length > MAX_ITEMS) invalid = 1;
          }
        }
        if (inputItems && !invalid) {
          inputItems.forEach(function (item) {
            if (!item || typeof item !== "object" || Array.isArray(item)) {
              invalid += 1;
              return;
            }
            var id = typeof item.id === "string" && item.id.trim() ? item.id : null;
            var url = typeof item.url === "string" && item.url.trim() ? safeCanonical(canonical, item.url) : null;
            if ((id && !ENTRY_ID.test(id)) || (!id && !url) || (item.url && !url) ||
                (item.savedAt !== undefined && typeof item.savedAt !== "string") ||
                (item.title !== undefined && typeof item.title !== "string")) {
              invalid += 1;
              return;
            }
            var itemRow = matchRecord({ id: id, url: url });
            var candidate = normalizedRecord({ id: id, url: url, savedAt: item.savedAt, title: item.title }, itemRow);
            var key = keyForRecord(candidate);
            if (!key) {
              invalid += 1;
              return;
            }
            if (seen.has(key) || existingKeys.has(key)) {
              duplicate += 1;
              return;
            }
            seen.add(key);
            candidates.push(candidate);
            added += 1;
            if (!itemRow) unknown += 1;
          });
        }
        if (candidates.length + records.length > MAX_ITEMS) {
          invalid += candidates.length;
          candidates = [];
          added = 0;
          unknown = 0;
        }
        return {
          added: added,
          duplicate: duplicate,
          unknown: unknown,
          invalid: invalid,
          apply: function () {
            ensureLatest();
            if (!candidates.length) {
              return { added: 0, duplicate: duplicate, unknown: unknown, invalid: invalid };
            }
            var merged = records.slice();
            var mergedKeys = new Set(merged.map(keyForRecord).filter(Boolean));
            var actuallyAdded = 0;
            candidates.forEach(function (candidate) {
              var key = keyForRecord(candidate);
              if (key && !mergedKeys.has(key)) {
                mergedKeys.add(key);
                merged.push(candidate);
                actuallyAdded += 1;
              }
            });
            if (merged.length > MAX_ITEMS || JSON.stringify({ version: 2, items: merged }).length > MAX_TEXT_LENGTH) {
              setWarning("导入内容超过收藏容量；现有收藏未修改，请分批处理后再导入。");
              return { added: 0, duplicate: duplicate, unknown: unknown, invalid: invalid + 1 };
            }
            if (!actuallyAdded) {
              return { added: 0, duplicate: duplicate + candidates.length, unknown: unknown, invalid: invalid };
            }
            var firstAdded = records.length;
            records = merged;
            for (var i = firstAdded; i < records.length; i++) {
              pendingChanges.push({ key: keyForRecord(records[i]), record: records[i], index: i });
            }
            persist();
            return { added: actuallyAdded, duplicate: duplicate + candidates.length - actuallyAdded, unknown: unknown, invalid: invalid };
          }
        };
      }
    };

    api.undo = function () {
      if (!undoRecord) return false;
      ensureLatest();
      var key = keyForRecord(undoRecord);
      if (!records.some(function (record) { return keyForRecord(record) === key; })) {
        var index = Math.max(0, Math.min(undoIndex, records.length));
        records.splice(index, 0, undoRecord);
        pendingChanges.push({ key: key, record: undoRecord, index: index });
      }
      undoRecord = null;
      undoIndex = -1;
      persist();
      return true;
    };

    return api;
  }

  root.NaiFavorites = { create: create };
})(typeof window !== "undefined" ? window : globalThis);
