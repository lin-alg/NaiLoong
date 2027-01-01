(function () {
  "use strict";

  const CONFIG = {
    repo: "https://github.com/lin-alg/NaiLoong",
    dataBase: "data/",
    tagDimensions: "data/tag-translations.json",
    fallback: "assets/placeholders/fallback.gif",
    petData: "data/pet.json",
    uploadUrl: "https://wplace-gallery.linalg.tech/api/images/upload"
  };

  const PAGE_SIZES = [4, 8, 16, 32, 64];
  const DEFAULT_PAGE_SIZE = 16;
  const STAGGER_CAP = 14;
  const MAX_UPLOAD_FILES = 10;
  const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
  const UPLOAD_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);
  const UPLOAD_EXTENSIONS = /\.(?:jpe?g|png|gif|webp)$/i;

  const el = {};
  const state = {
    manifest: [],
    coverVoices: null,
    tagDimensions: {},
    chars: new Map(),
    pageSize: DEFAULT_PAGE_SIZE,
    partial: false
  };
  let library, catalog, favorites, detail, origin, lastHash;
  let visibleRows = [];
  let undoFavoriteRow = null;
  let favoriteNoticeTimer;
  const uploadState = {
    entries: [],
    request: null,
    uploading: false
  };
  const cache = new Map();
  const context = { url: "", title: "", anchor: null };
  let voiceAudio = null;
  let voiceAudioSrc = "";
  let voicePlaying = "";
  let voiceSource = null;
  let voiceStopTimer = 0;
  let voiceRequest = 0;
  let voiceEnded = null;
  const voiceBuffers = new Map();
  const voiceMedia = new Map();
  let voiceContext = null;
  let voiceResumePromise = null;
  let petAnimationData = null;
  let petSheetReady = null;
  const homeImages = new Map();
  const menuSpriteFrames = new WeakMap();

  // icons.js 没加载时按空图标处理，页面其余功能不受影响。
  const ICONS = window.NaiIcons || { svg: () => "", markup: () => "", hydrate: () => {} };
  const EASTER_EGG = {
    fallbackSrc: "assets/audio/nailong_laugh.mp3",
    chance: 0.25,
    volume: 0.7
  };

  const ICON_DOWNLOAD =
    '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M8 1.25a.75.75 0 0 1 .75.75v6.19l1.72-1.72a.75.75 0 1 1 1.06 1.06l-3 3a.75.75 0 0 1-1.06 0l-3-3a.75.75 0 1 1 1.06-1.06l1.78 1.78V2A.75.75 0 0 1 8 1.25Z"/><path fill="currentColor" d="M2.75 10a.75.75 0 0 1 .75.75v2.5c0 .138.112.25.25.25h8.5a.25.25 0 0 0 .25-.25v-2.5a.75.75 0 0 1 1.5 0v2.5A1.75 1.75 0 0 1 12.25 15h-8.5A1.75 1.75 0 0 1 2 13.25v-2.5a.75.75 0 0 1 .75-.75Z"/></svg>';
  const ICON_ZOOM =
    '<svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M10.68 11.74a6 6 0 1 1 1.06-1.06l3.04 3.04a.75.75 0 1 1-1.06 1.06l-3.04-3.04ZM11.5 7a4.5 4.5 0 1 0-9 0 4.5 4.5 0 0 0 9 0Z"/><path d="M7 4.75v4.5M4.75 7h4.5" stroke="currentColor" stroke-width="1.25" stroke-linecap="round"/></svg>';
  const ICON_LINK =
    '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M7.775 3.275a.75.75 0 0 0 1.06 1.06l1.25-1.25a2 2 0 1 1 2.83 2.83l-2.5 2.5a2 2 0 0 1-2.83 0 .75.75 0 0 0-1.06 1.06 3.5 3.5 0 0 0 4.95 0l2.5-2.5a3.5 3.5 0 0 0-4.95-4.95l-1.25 1.25Zm-4.69 9.64a2 2 0 0 1 0-2.83l2.5-2.5a2 2 0 0 1 2.83 0 .75.75 0 0 0 1.06-1.06 3.5 3.5 0 0 0-4.95 0l-2.5 2.5a3.5 3.5 0 0 0 4.95 4.95l1.25-1.25a.75.75 0 0 0-1.06-1.06l-1.25 1.25a2 2 0 0 1-2.83 0Z"/></svg>';
  const ICON_MARKDOWN =
    '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M14.85 3c.63 0 1.15.52 1.15 1.15v7.7c0 .63-.52 1.15-1.15 1.15H1.15c-.63 0-1.15-.52-1.15-1.15v-7.7C0 3.52.52 3 1.15 3ZM9 11v-4H7v4H5.5L8 13.5 10.5 7H9Zm4.5 0h-2V6h-2v5h-2l3 3.5 3-3.5Z"/></svg>';

  const CTX_ACTIONS = [
    { action: "download", label: "下载图片", icon: ICON_DOWNLOAD },
    { action: "copy-url", label: "复制图片 URL", icon: ICON_LINK },
    { action: "copy-markdown", label: "复制为 Markdown", icon: ICON_MARKDOWN }
  ];
  const CTX_MARGIN = 8;

  function $(id) {
    return document.getElementById(id);
  }

  function esc(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, (ch) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;"
    })[ch]);
  }

  async function fetchJSON(path) {
    if (cache.has(path)) return cache.get(path);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10000);
      try {
        const res = await fetch(path, { cache: "no-cache", signal: controller.signal });
        if (!res.ok) throw new Error(path + " → HTTP " + res.status);
        const data = await res.json();
        cache.set(path, data);
        return data;
      } catch (err) {
        // 并行预载时遇到临时断连可以重试；HTTP 错误、无效 JSON 和超时正常报错。
        if (err.name !== "TypeError" || attempt === 2) throw err;
        await new Promise((resolve) => setTimeout(resolve, 180 * (attempt + 1)));
      } finally { clearTimeout(timer); }
    }
  }

  function toast(message) {
    el.toast.textContent = message;
    el.toast.hidden = false;
    requestAnimationFrame(() => el.toast.classList.add("is-on"));
    clearTimeout(toast._timer);
    clearTimeout(toast._hide);
    toast._timer = setTimeout(() => {
      el.toast.classList.remove("is-on");
      toast._hide = setTimeout(() => {
        el.toast.hidden = true;
      }, 200);
    }, 1800);
  }

  function applyRepoLinks() {
    document.querySelectorAll("[data-repo-link]").forEach((node) => {
      node.href = CONFIG.repo + (node.dataset.repoSuffix || "");
    });
    document.querySelectorAll("a[href]").forEach((node) => {
      let url = null;
      try {
        url = new URL(node.href, location.href);
      } catch (err) {
        return;
      }
      const external = (url.protocol === "https:" || url.protocol === "http:") && url.host !== location.host;
      if (!external) return;
      node.target = "_blank";
      node.rel = "noopener noreferrer";
    });
  }

  function uploadFileError(file) {
    if (!UPLOAD_EXTENSIONS.test(file.name) || (file.type && !UPLOAD_TYPES.has(file.type))) {
      return "仅支持 JPG、PNG、GIF 或 WebP 图片";
    }
    if (!file.size) return "文件为空，请重新选择";
    if (file.size > MAX_UPLOAD_BYTES) return "图片超过 5 MB，请压缩后重新选择";
    return "";
  }

  function releaseUploadFiles() {
    uploadState.entries.forEach((entry) => {
      if (entry.preview) URL.revokeObjectURL(entry.preview);
    });
    uploadState.entries = [];
  }

  function renderUploadList() {
    const labels = { pending: "等待上传", uploading: "上传中", success: "上传成功", error: "上传失败", invalid: "无法上传", unknown: "结果未确认" };
    el.uploadList.innerHTML = uploadState.entries.map((entry, index) => {
      const file = entry.file;
      const size = file.size < 1024 * 1024
        ? Math.max(1, Math.round(file.size / 1024)) + " KB"
        : (file.size / (1024 * 1024)).toFixed(1) + " MB";
      return '<li class="upload-item" data-status="' + entry.status + '">' +
        (entry.preview ? '<img class="upload-thumbnail" src="' + esc(entry.preview) + '" alt="">' : '<span class="upload-thumbnail"></span>') +
        '<div class="upload-item-info"><span class="upload-item-name">' + esc(file.name) + '</span>' +
        '<span class="upload-item-size">' + size + '</span>' +
        (entry.message ? '<p class="upload-item-message">' + esc(entry.message) + '</p>' : '') + '</div>' +
        '<span class="upload-item-status">' + (entry.status === "uploading" ? '<span class="upload-spinner" aria-hidden="true"></span>' : '') +
        labels[entry.status] + '</span>' +
        (entry.status === "success" ? "" :
          '<button class="btn btn-ghost icon-btn upload-remove" type="button" data-upload-remove="' + index + '" aria-label="移除 ' + esc(file.name) + '" title="移除图片"' +
          (uploadState.uploading ? ' disabled' : '') + '>' + el.uploadDialogClose.innerHTML + '</button>') + '</li>';
    }).join("");
    const entries = uploadState.entries;
    const invalid = entries.some((entry) => entry.status === "invalid");
    const remaining = entries.filter((entry) => entry.status !== "success" && entry.status !== "unknown");
    el.uploadSubmit.disabled = uploadState.uploading || !remaining.length || invalid;
    el.uploadSubmit.hidden = entries.length > 0 && !remaining.length;
    const hasPending = entries.some(entry => entry.status === "pending");
    el.uploadSubmit.textContent = uploadState.uploading ? "正在上传…" :
      hasPending && entries.some(entry => entry.status === "unknown") ? "继续未上传图片" :
      !hasPending && entries.some(entry => entry.status === "error") ? "重试失败图片" : "开始上传";
    el.uploadStop.hidden = !uploadState.uploading;
    el.uploadChoose.querySelector("span:last-child").textContent = !entries.length ? "选择图片" :
      remaining.length ? "重新选择图片" : "继续上传其他图片";
    el.uploadSelection.classList.toggle("is-error", invalid);
    el.uploadSelection.textContent = entries.length
      ? "已选择 " + entries.length + " / " + MAX_UPLOAD_FILES + " 张" + (invalid ? "，请移除不符合要求的图片。" : "")
      : "支持 JPG、PNG、GIF 和 WebP";
    if (uploadState.uploading) el.uploadSelection.textContent = "停止上传不会撤回服务已接收的图片。";
  }

  function setUploadProgress(percent, processed, total, message) {
    const value = Math.max(0, Math.min(100, Math.round(percent)));
    el.uploadProgressBar.style.width = value + "%";
    el.uploadProgressTrack.setAttribute("aria-valuenow", String(value));
    el.uploadProgressCount.textContent = processed + " / " + total;
    el.uploadProgressStatus.textContent = message;
  }

  function selectUploadFiles() {
    if (uploadState.uploading) return;
    const files = Array.from(el.uploadInput.files || []);
    el.uploadInput.value = "";
    if (!files.length) return;
    if (files.length > MAX_UPLOAD_FILES) {
      el.uploadSelection.textContent = "每次最多选择 " + MAX_UPLOAD_FILES + " 张。" +
        (uploadState.entries.length ? "已保留上次选择的图片。" : "请重新选择。");
      el.uploadSelection.classList.add("is-error");
      return;
    }
    releaseUploadFiles();
    uploadState.entries = files.map((file) => {
      const error = uploadFileError(file);
      return { file, status: error ? "invalid" : "pending", message: error, preview: error ? "" : URL.createObjectURL(file) };
    });
    el.uploadCancel.textContent = "取消";
    renderUploadList();
    setUploadProgress(0, 0, files.length, "等待上传");
  }

  function uploadOne(entry, onProgress) {
    return new Promise((resolve, reject) => {
      const request = new XMLHttpRequest();
      uploadState.request = request;
      request.addEventListener("abort", () => reject(new DOMException("服务可能已接收此图，继续上传时会跳过。", "AbortError")));
      request.open("POST", CONFIG.uploadUrl);
      request.timeout = 120000;
      request.upload.addEventListener("progress", (event) => {
        if (event.lengthComputable && event.total) onProgress(event.loaded / event.total);
      });
      request.addEventListener("load", () => {
        let payload;
        try {
          payload = JSON.parse(request.responseText);
        } catch (error) {
          reject(new Error("服务器返回异常，请稍后重试。"));
          return;
        }
        if (request.status < 200 || request.status >= 300 || !payload || payload.success !== true) {
          reject(new Error(payload && payload.error ? payload.error : "上传失败（HTTP " + request.status + "）。"));
          return;
        }
        resolve(payload);
      });
      request.addEventListener("error", () => reject(new Error("无法连接上传服务，请检查网络或稍后重试。")));
      request.addEventListener("timeout", () => reject(new Error("上传超时，请稍后重试。")));
      const formData = new FormData();
      formData.append("file", entry.file, entry.file.name);
      request.send(formData);
    });
  }

  function summarizeUpload() {
    const entries = uploadState.entries;
    const total = entries.length;
    const done = entries.filter(item => item.status === "success").length;
    const failed = entries.filter(item => item.status === "error").length;
    const unknown = entries.filter(item => item.status === "unknown").length;
    const processed = done + failed + unknown;
    const summary = ["成功 " + done + " 张"];
    if (failed) summary.push("失败 " + failed + " 张");
    if (unknown) summary.push("结果未确认 " + unknown + " 张");
    if (total > processed) summary.push("未上传 " + (total - processed) + " 张");
    setUploadProgress(total ? processed / total * 100 : 0, processed, total,
      !total ? "等待选择图片" : !processed ? "等待上传" : summary.join("，"));
  }

  async function startUpload() {
    const entries = uploadState.entries;
    if (uploadState.uploading || !entries.length || entries.some((entry) => entry.status === "invalid")) return;
    const status = entries.some(entry => entry.status === "pending") ? "pending" : "error";
    const pending = entries.filter(entry => entry.status === status);
    if (!pending.length) return;
    uploadState.uploading = true;
    [el.uploadInput, el.uploadChoose, el.uploadCancel, el.uploadDialogClose].forEach((node) => { node.disabled = true; });
    el.uploadDialog.setAttribute("aria-busy", "true");
    let processed = entries.length - pending.length;
    try {
      for (const entry of pending) {
        entry.status = "uploading";
        entry.message = "";
        renderUploadList();
        if (entry === pending[0]) focusQuietly(el.uploadStop);
        setUploadProgress(processed / entries.length * 100, processed, entries.length, "正在上传：" + entry.file.name);
        try {
          await uploadOne(entry, (fraction) => {
            setUploadProgress((processed + fraction) / entries.length * 100, processed, entries.length,
              (fraction === 1 ? "正在保存：" : "正在上传：") + entry.file.name);
          });
          entry.status = "success";
        } catch (error) {
          entry.status = error.name === "AbortError" ? "unknown" : "error";
          entry.message = error.message || "上传失败，请稍后重试。";
          if (entry.status === "unknown") break;
        }
        processed += 1;
        renderUploadList();
        setUploadProgress(processed / entries.length * 100, processed, entries.length, "已处理 " + processed + " 张");
      }
    } finally {
      uploadState.request = null;
      uploadState.uploading = false;
      [el.uploadInput, el.uploadChoose, el.uploadCancel, el.uploadDialogClose].forEach((node) => { node.disabled = false; });
      el.uploadDialog.setAttribute("aria-busy", "false");
      renderUploadList();
    }
    summarizeUpload();
    el.uploadCancel.textContent = "关闭";
    focusQuietly(entries.some(entry => entry.status === "unknown") ? el.uploadProgressStatus :
      el.uploadSubmit.hidden ? el.uploadCancel : el.uploadSubmit);
  }

  function closeUploadDialog() {
    if (!uploadState.uploading) el.uploadDialog.close();
  }

  function openUploadDialog() {
    closeContextMenu(false);
    setMobileMenu(false);
    if (el.uploadDialog.open) return;
    if (!history.state?.upload) history.pushState({ ...history.state, upload: true }, "", location.href);
    if (typeof el.uploadDialog.showModal === "function") el.uploadDialog.showModal();
    else el.uploadDialog.setAttribute("open", "");
    focusQuietly(el.uploadChoose);
    syncPetPause();
  }

  function setMobileMenu(open) {
    el.mobileNav.hidden = !open;
    el.mobileMenuToggle.setAttribute("aria-expanded", String(open));
    el.mobileMenuToggle.setAttribute("aria-label", open ? "关闭菜单" : "打开菜单");
    el.mobileMenuToggle.title = open ? "关闭菜单" : "打开菜单";
  }

  function charDir(meta) {
    const first = meta.subcategories && meta.subcategories[0] ? meta.subcategories[0].file : "";
    const cut = first.indexOf("/") === -1 ? "" : first.slice(0, first.indexOf("/") + 1);
    return cut;
  }

  async function loadVoice(meta) {
    if (!meta || !meta.voice) return [];
    let items;
    try {
      items = await fetchJSON(CONFIG.dataBase + meta.voice);
    } catch (err) {
      return [];
    }
    if (!Array.isArray(items)) return [];
    return items.filter(item => item && typeof item.src === "string" && item.src.trim());
  }

  function voiceMetaFor(meta, manifest) {
    if (!meta || meta.voice || meta.id === "naidan") return meta;
    return manifest.find((item) => item.id === "naiwa") || meta;
  }

  async function loadChar(meta) {
    const subs = new Map();
    const entries = await Promise.all(meta.subcategories.map(async sub => {
      try {
        const items = await fetchJSON(CONFIG.dataBase + sub.file);
        if (!Array.isArray(items)) throw new Error(sub.file);
        return { meta: sub, items };
      } catch (err) {
        state.partial = true;
        return { meta: sub, items: [] };
      }
    }));
    for (const sub of entries) subs.set(sub.meta.id, sub);
    const path = meta.tags || charDir(meta) + "tags.json";
    const tags = await fetchJSON(CONFIG.dataBase + path).catch(() => {
      state.partial = true;
      return {};
    });
    const tagIndex = window.MemeSearch.buildTagIndex(tags, state.tagDimensions);
    return { meta, subs, tagIndex, total: entries.reduce((sum, sub) => sum + sub.items.length, 0), voice: [] };
  }

  function currentChar() {
    return library?.currentChar() || null;
  }

  function skeletonMarkup(count) {
    let out = "";
    for (let i = 0; i < count; i += 1) {
      out +=
        '<div class="skeleton"><div class="skeleton-media"></div>' +
        '<div class="skeleton-line"></div><div class="skeleton-line short"></div></div>';
    }
    return out;
  }

  function imageCardData(url, title, tags) {
    const source = window.GhImg && window.GhImg.sourceDetails
      ? window.GhImg.sourceDetails(url)
      : null;
    return {
      originalUrl: window.GhImg ? window.GhImg.link(url) : url,
      imageTitle: title || "原图",
      imageTags: JSON.stringify(Array.isArray(tags) ? tags : []),
      sourceOwner: source ? source.owner : "",
      sourceOwnerUrl: source ? source.profileUrl : "",
      sourceFile: source ? source.url : ""
    };
  }

  function showFavoriteNotice() {
    const notice = $("favoriteNotice");
    notice.hidden = false;
    notice.classList.add("is-floating");
    clearTimeout(favoriteNoticeTimer);
    function tuckAway() {
      if (!notice.hidden && notice.matches(":focus-within, :hover")) {
        favoriteNoticeTimer = setTimeout(tuckAway, 1000);
      } else {
        notice.classList.remove("is-floating");
      }
    }
    favoriteNoticeTimer = setTimeout(tuckAway, 7000);
  }

  function toggleFavorite(row) {
    const removed = favorites.has(row);
    const added = favorites.toggle(row);
    if (added === removed) {
      toast(favorites.warning() || "收藏状态已更新");
      library.render();
      return;
    }
    if (removed) {
      undoFavoriteRow = row;
      $("removedFavorite").textContent = "已取消收藏「" + row.item.title + "」";
      showFavoriteNotice();
    } else if (row === undoFavoriteRow) {
      undoFavoriteRow = null;
      $("favoriteNotice").hidden = true;
    }
    if (library.isFavorites()) {
      const index = visibleRows.indexOf(row);
      library.refresh();
      if (!detail) {
        const card = gridCard(Math.min(index, visibleRows.length - 1));
        focusQuietly(card?.querySelector("[data-favorite-toggle]") || $("undoFavorite"));
      }
    } else {
      const card = gridCard(visibleRows.indexOf(row));
      if (card) {
        const button = card.querySelector("[data-favorite-toggle]");
        button.classList.toggle("is-on", !removed);
        button.setAttribute("aria-pressed", String(!removed));
        button.setAttribute("aria-label", (removed ? "收藏：" : "取消收藏：") + row.item.title);
        button.title = removed ? "添加到收藏夹" : "取消收藏";
      }
    }
    if (detail) syncDetailFavorite();
    if (favorites.warning()) toast(favorites.warning());
  }

  function cardMarkup(row, index) {
    const { item, charMeta, subId, labels } = row;
    const alt = item.title + " · " + charMeta.name;
    const sub = charMeta.subcategories.find(entry => entry.id === subId);
    const isFavorite = favorites.has(row);
    const preview = window.GhImg && sub
      ? window.GhImg.preview(item.url, charMeta.id, sub.id)
      : null;
    const legacyPreview = window.GhImg && sub
      ? window.GhImg.previewLegacy(item.url, charMeta.id, sub.id)
      : null;
    const localFallback = typeof item.url === "string" && item.url.indexOf("assets/placeholders/") === 0
      ? (window.GhImg ? window.GhImg.compressedAsset(item.url) : item.url)
      : (window.GhImg ? window.GhImg.compressedAsset(CONFIG.fallback) : CONFIG.fallback);
    const src = esc(preview || localFallback);
    const cardData = imageCardData(item.url, item.title, labels);
    const link = esc(cardData.originalUrl);

    return (
      '<article class="card" style="--i:' +
      Math.min(index, STAGGER_CAP) +
      '" data-original-url="' +
      link +
      '" data-image-title="' +
      esc(item.title) +
      '" data-image-tags="' +
      esc(cardData.imageTags) +
      '" data-source-owner="' +
      esc(cardData.sourceOwner) +
      '" data-source-owner-url="' +
      esc(cardData.sourceOwnerUrl) +
      '" data-source-file="' +
      esc(cardData.sourceFile) +
      '" data-index="' + index +
      '" data-char-id="' + esc(charMeta.id) +
      '" data-char-name="' + esc(charMeta.name) +
      '" data-sub-id="' + esc(subId) +
      '">' +
      '<button class="card-open" type="button" aria-label="查看原图：' +
      esc(item.title) +
      '">' +
      ICON_ZOOM +
      "</button>" +
      (row.media === "static" && canCopyImage() ?
        '<button class="card-copy" type="button" aria-label="复制图片：' + esc(item.title) + '">复制图片</button>' : "") +
      (row.media === "animated" ? '<span class="motion-label">动图</span>' : "") +
      '<div class="card-media"><img data-original-url="' +
      link +
      '" src="' +
      src +
      '"' +
      (legacyPreview && legacyPreview !== preview
        ? ' data-preview-legacy="' + esc(legacyPreview) + '"'
        : "") +
      ' alt="' +
      esc(alt) +
      '" loading="' + (index < 6 ? "eager" : "lazy") + '" decoding="async"></div>' +
      '<div class="card-body"><div class="card-head">' +
      '<h3 class="card-title">' +
      esc(item.title) +
      "</h3>" +
      '<a class="btn btn-ghost icon-btn download-btn" href="' +
      link +
      '" download title="下载原图" aria-label="下载原图：' + esc(item.title) + '">' +
      ICON_DOWNLOAD +
      "</a>" +
      '<button class="btn btn-ghost icon-btn favorite-btn' + (isFavorite ? " is-on" : "") + '" type="button" data-favorite-toggle aria-pressed="' + isFavorite + '" aria-label="' + (isFavorite ? "取消收藏：" : "收藏：") + esc(item.title) + '" title="' + (isFavorite ? "取消收藏" : "添加到收藏夹") + '">' +
      '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m8 1.75 1.94 3.93 4.34.63-3.14 3.06.74 4.32L8 11.65l-3.88 2.04.74-4.32L1.72 6.31l4.34-.63L8 1.75Z"/></svg></button>' +
      "</div>" +
      "</div></article>"
    );
  }

  function pageNumbers(page, pageCount) {
    if (pageCount <= 7) {
      const all = [];
      for (let i = 1; i <= pageCount; i += 1) all.push(i);
      return all;
    }
    const pages = [1, pageCount];
    for (let i = Math.max(2, page - 1); i <= Math.min(pageCount - 1, page + 1); i += 1) {
      pages.push(i);
    }
    pages.sort((a, b) => a - b);
    const out = [];
    let prev = 0;
    pages.forEach((p) => {
      if (prev && p - prev > 1) out.push("…");
      out.push(p);
      prev = p;
    });
    return out;
  }

  function pagerMarkup(page, pageCount, matched, rangeStart, rangeEnd) {
    const options = PAGE_SIZES.map(
      (size) =>
        '<option value="' +
        size +
        '"' +
        (size === state.pageSize ? " selected" : "") +
        ">" +
        size +
        "</option>"
    ).join("");

    // 追加的多页合成一个当前位置，避免页码指回已经显示的表情。
    const last = Math.ceil(rangeEnd / state.pageSize);
    const numbers = pageNumbers(page, pageCount - (last - page))
      .map((slot) => {
        if (slot === "…") return '<span class="pager-ellipsis" aria-hidden="true">…</span>';
        if (slot === page) {
          const label = last === page ? page : page + "–" + last;
          return '<span class="pager-btn pager-num is-on" aria-current="page" aria-label="当前第 ' +
            label + ' 页">' + label + '</span>';
        }
        const p = slot < page ? slot : slot + last - page;
        return (
          '<button class="pager-btn pager-num" type="button" data-page="' +
          p +
          '" aria-label="第 ' +
          p +
          ' 页">' +
          p +
          "</button>"
        );
      })
      .join("");

    return (
      '<div class="pager-info"><strong>' +
      matched +
      "</strong> 张表情 · 第 " +
      rangeStart +
      "-" +
      rangeEnd +
      ' 张</div>' +
      '<div class="pager-nav">' +
      '<button class="pager-btn" type="button" data-page="prev"' +
      (page <= 1 ? " disabled" : "") +
      ">‹ 上一页</button>" +
      '<div class="pager-numbers">' + numbers + '</div>' +
      '<button class="pager-btn" type="button" data-page="next"' +
      (rangeEnd >= matched ? " disabled" : "") +
      ">下一页 ›</button>" +
      "</div>" +
      '<label class="pager-size">每页 <select class="page-size-select" aria-label="每页表情数">' +
      options +
      "</select>张</label>"
    );
  }

  // 行跨度由实际图高和标题决定，窄屏、缩放和预览失败时都保留阅读顺序。
  const gridObserver = typeof ResizeObserver === "function" ? new ResizeObserver(entries => {
    for (const entry of entries) {
      const height = entry.borderBoxSize?.[0]?.blockSize || entry.target.offsetHeight;
      if (height) entry.target.style.gridRowEnd = "span " + Math.ceil((height + 16) / 4);
    }
  }) : null;

  function gridCard(index) {
    return el.grid.querySelector('[data-index="' + index + '"]');
  }

  function renderCards(page, total, size) {
    state.pageSize = size;
    $("storageWarning").textContent = favorites.warning();
    $("storageWarning").hidden = !favorites.warning();
    const start = page.appendFrom || 0;
    visibleRows = page.items;
    if (!start) {
      gridObserver?.disconnect();
      el.grid.replaceChildren();
    }
    const boundary = Math.max(0, page.directCount - page.start);
    const hasRelated = boundary < visibleRows.length;
    const previousChildren = el.grid.children.length;
    el.grid.classList.toggle("has-related", hasRelated);
    el.grid.insertAdjacentHTML("beforeend", visibleRows.slice(start).map((row, i) => {
      const heading = i + start === boundary ? '<h3 class="related-heading">相关结果</h3>' : "";
      return heading + cardMarkup(row, i + start);
    }).join(""));
    el.grid.classList.toggle("flow", !!gridObserver);
    Array.from(el.grid.children).slice(previousChildren).forEach(card => {
      if (!card.classList.contains("card")) return;
      gridObserver?.observe(card);
      const img = card.querySelector("img");
      if (window.GhImg) window.GhImg.decorate(img);
      if (img.complete && img.naturalWidth > 0) img.classList.add("is-loaded");
    });
    el.pagerBottom.hidden = page.pages <= 1;
    el.pagerBottom.innerHTML = el.pagerBottom.hidden ? "" : pagerMarkup(page.number, page.pages, total, page.start + 1, page.start + page.items.length);
  }

  // 列表自身保留锚点。单独分享专题时，地址里不携带浏览记录。
  function navigateSet(event) {
    if (event.defaultPrevented || event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest(".set-cover, .set-matches, .role-cover, #matchedSets a, #scope .scope-heading a, #scope .whole-set, .library-bottom a, .header-nav a, #mobileNav a");
    if (!link) return;
    const from = history.state?.setOrigin;
    const backToList = (link.hash === "#discover" || link.hash === "#favorites") &&
      from?.hash.split("?")[0] === link.hash;
    if (from && (link.hasAttribute("data-set-back") || backToList)) {
      event.preventDefault();
      history.pushState({ ...from.listState, returnCard: from.card }, "", from.hash);
      applyRoute();
      return;
    }
    if (!link.hash.startsWith("#set/") && !link.matches(".role-cover")) return;
    if (link.closest("#scope")) {
      if (from) {
        event.preventDefault();
        history.pushState({ setOrigin: from }, "", link.hash);
        applyRoute();
      }
      return;
    }
    const list = link.closest("#discover, #savedSets, #matchedSets");
    if (!list) return;
    event.preventDefault();
    const card = { hash: link.hash, offset: link.getBoundingClientRect().top, scroll: window.scrollY };
    const listState = { browseSeed: history.state?.browseSeed, pageSize: history.state?.pageSize };
    const ids = list.id === "matchedSets"
      ? window.MemeSearch.searchSets(catalog, $("searchInput").value).map(set => set.id)
      : Array.from(list.querySelectorAll(".set-cover"), a => a.hash.slice(5));
    const hash = library.isSavedSets() && location.hash === "#favorites" ? "#favorites?tab=sets" : location.hash;
    history.replaceState({ ...history.state, returnCard: card }, "", hash);
    history.pushState({ setOrigin: { hash, card, ids, listState } }, "", link.hash);
    applyRoute();
  }

  function restoreListCard(saved) {
    const card = [...$("main").querySelectorAll(".set-cover, .set-matches, .role-cover, #matchedSets a")]
      .find(link => link.hash === saved.hash && link.getClientRects().length);
    const y = card ? window.scrollY + card.getBoundingClientRect().top - saved.offset : saved.scroll;
    window.scrollTo({ top: y, behavior: "instant" });
    focusQuietly(card || ($("discover").hidden ? $("searchInput") : $("discoverSearch")));
  }

  function focusSetStar(set) {
    const button = [...document.querySelectorAll("[data-set-star]")].find(node =>
      node.dataset.setStar === set.id && node.offsetWidth);
    focusQuietly(button || $("scope").querySelector("[aria-current]") || $("searchInput"));
  }

  function syncSetStars() {
    for (const button of document.querySelectorAll("[data-set-star]")) {
      const set = catalog.setById.get(button.dataset.setStar);
      if (!set) continue;
      const on = favorites.hasSet(set);
      const label = on ? "取消收藏专题" : "收藏专题";
      button.setAttribute("aria-pressed", String(on));
      button.setAttribute("aria-label", label + "：" + set.title);
      button.title = label;
      button.firstChild.nodeValue = on ? "★" : "☆";
      if (button.lastElementChild) button.lastElementChild.textContent = on ? "已收藏" : "收藏专题";
    }
  }

  function toggleSet(button) {
    const id = button.dataset.setStar;
    const set = catalog.setById.get(id) || favorites.missingSets().find(item => item.id === id);
    if (!set) return;
    const removed = favorites.hasSet(set);
    const added = favorites.toggleSet(set);
    if (removed === added) { toast(favorites.warning() || "收藏状态已更新"); return; }
    if (removed) {
      undoFavoriteRow = set;
      $("removedFavorite").textContent = "已取消收藏专题「" + (set.title || set.id) + "」";
      showFavoriteNotice();
    } else if (undoFavoriteRow?.id === id && !undoFavoriteRow.item) {
      undoFavoriteRow = null;
      $("favoriteNotice").hidden = true;
    }
    if (library.isSavedSets()) {
      library.refresh();
      focusQuietly($("undoFavorite"));
    } else syncSetStars();
    if (favorites.warning()) toast(favorites.warning());
    else if (added) toast("已收藏专题");
  }

  function applyRoute() {
    const hash = location.hash;
    const view = window.LibraryRoute.entry(hash, location.hostname);
    const detailRow = hash.startsWith("#m/") ? catalog?.byId.get(hash.slice(3)) : null;
    const setTitle = hash.startsWith("#set/") ? catalog?.setById.get(hash.slice(5).split("?")[0])?.title : "";
    document.documentElement.dataset.view = view;
    window.NaiPet?.syncPlacement();
    document.title = view === "portal" ? "奶-hub — 奶家人的圣地" : view === "contribute" ? "参与奶-hub" :
      hash.startsWith("#m/") ? (detailRow?.item.title || "表情详情") + " · 奶-hub" :
        /^#favorites(?:\?|$)/.test(hash) ? "我的收藏 · 奶-hub" :
          hash.startsWith("#set/") ? (setTitle || "表情套装") + " · 奶-hub 专题" :
            /^#discover(?:\?|$)/.test(hash) ? "奶-hub 专题" : "奶-hub 表情库";
    const skipLink = document.querySelector(".skip-link");
    if (skipLink) skipLink.setAttribute("href", view === "portal" ? "#library" : view === "contribute" ? "#contribute" : "#main");
    setMobileMenu(false);
    if (view === "portal") {
      preparePortal();
      library?.frontPage();
    }
    if (view !== "portal") {
      stopVoice();
    }
    if (!library) return;
    if (history.state?.upload && !el.uploadDialog.open) openUploadDialog();
    const returning = origin && hash === origin.hash;
    if (detail) closeDetail(false);
    if (hash.startsWith("#m/")) {
      const row = catalog.byId.get(hash.slice(3));
      origin = history.state?.fromLibrary || null;
      library.restore(origin?.hash || "#library", origin?.pageSize);
      if (row) { openDetail(row, null, true); return; }
      toast("这张表情暂时不可用，已回到表情库");
      history.replaceState(null, "", "#library");
      document.title = "奶-hub 表情库";
    }
    if (view !== "library") library.leave();
    else if (!returning || library.isFavorites()) library.restore(location.hash);
    else library.updateTitle();
    const previous = origin;
    origin = null;
    if (returning) {
      window.scrollTo({ top: previous.scroll, behavior: "instant" });
      const slot = previous.id ? visibleRows.findIndex(row => row.item.id === previous.id) : previous.index;
      const target = previous.random ? el.randomBtn : gridCard(slot)?.querySelector(".card-open");
      focusQuietly(target && !target.disabled ? target : library.isFavorites() && undoFavoriteRow ? $("undoFavorite") : el.resultCount);
    } else if (lastHash !== undefined) {
      if (view === "contribute") {
        const target = $("contribute");
        window.scrollTo({ top: 0, behavior: "instant" });
        focusQuietly(target);
      } else if (history.state?.returnCard) {
        restoreListCard(history.state.returnCard);
      } else {
        window.scrollTo({ top: 0, behavior: "instant" });
        if (view === "library") focusQuietly(library.isSavedSets() ? $("scope").querySelector("[aria-current]") : $("discover").hidden ? el.resultCount : $("discover").querySelector("h1"));
      }
    }
    lastHash = location.hash;
  }

  function markBroken(img) {
    const media = img.closest(".card-media");
    if (!media) return;
    img.remove();
    media.classList.add("is-broken");
    media.innerHTML = "<span>预览加载失败，点开查看原图</span>";
  }

  function saveBlob(blob, name) {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = name;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }

  async function originalFile(url, signal) {
    const candidates = window.GhImg ? window.GhImg.candidates(url) : [url];
    const deadline = Date.now() + 16000;
    for (const candidate of candidates) {
      if (signal?.aborted || Date.now() >= deadline) break;
      const attempt = new AbortController();
      const cancel = () => attempt.abort();
      const timer = setTimeout(cancel, Math.min(6000, deadline - Date.now()));
      signal?.addEventListener("abort", cancel, { once: true });
      try {
        const response = await fetch(candidate, { mode: "cors", signal: attempt.signal });
        if (!response.ok) continue;
        const blob = await response.blob();
        const ext = await fileExtension(blob);
        if (!ext || attempt.signal.aborted) continue;
        const path = new URL(url, location.href).pathname;
        const name = decodeURIComponent(path.split("/").pop()).replace(/\.[^.]+$/, "").replace(/[<>:"/\\|?*]/g, "_");
        return new File([blob], (name || "meme") + "." + ext, { type: blob.type });
      } catch (err) {
        if (signal?.aborted) throw err;
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", cancel);
      }
    }
    throw new Error("未能读取原图文件");
  }

  // 代理可能用 200 返回错误页。核对文件头和类型，下载时保留原始字节。
  async function fileExtension(blob) {
    if (!blob.size) return "";
    const signature = String.fromCharCode(...new Uint8Array(await blob.slice(0, 12).arrayBuffer()));
    if (blob.type === "image/jpeg" && signature.startsWith("\xff\xd8\xff")) return "jpg";
    if (blob.type === "image/png" && signature.startsWith("\x89PNG\r\n\x1a\n")) return "png";
    if (blob.type === "image/gif" && /^GIF8[79]a/.test(signature)) return "gif";
    if (blob.type === "image/webp" && signature.startsWith("RIFF") && signature.slice(8) === "WEBP") return "webp";
    return "";
  }

  function canCopyImage() {
    return navigator.clipboard?.write && window.ClipboardItem && window.createImageBitmap;
  }

  async function clipboardPng(source) {
    const file = await source;
    if (!file || file.type === "image/gif") throw new Error("请下载原图");
    if (file.type === "image/png") return file;
    const bitmap = await createImageBitmap(file);
    const canvas = document.createElement("canvas");
    try {
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      canvas.getContext("2d").drawImage(bitmap, 0, 0);
    } finally {
      bitmap.close();
    }
    const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("图片转换失败");
    return blob;
  }

  function copyImage(source) {
    // 在点击事件内申请写入，原图下载和转换完成后再交付 PNG。
    const png = clipboardPng(source);
    png.catch(() => {}); // 权限被拒时浏览器可能不会读取这个 Promise。
    return navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
  }

  async function downloadOriginal(url) {
    const active = detail?.url === url ? detail : null;
    if (active?.original === null) loadDetailImage(active);
    const file = await (active ? active.file : originalFile(url));
    if (!file) throw new Error("无法直接下载");
    saveBlob(file, file.name);
  }

  function markdownOf(target) {
    const alt = String(target.title || "").replace(/\s+/g, " ").replace(/[[\]]/g, "\\$&").trim();
    return "![" + (alt || "表情") + "](" + target.url + ")";
  }

  function legacyCopy(text, stage) {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.setAttribute("aria-hidden", "true");
    area.style.cssText = "position:fixed;top:0;left:-9999px;opacity:0;";
    stage.appendChild(area);
    let ok = false;
    try {
      area.select();
      ok = document.execCommand("copy");
    } catch (err) {
      ok = false;
    }
    area.remove();
    return ok;
  }

  async function copyText(text, stage) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (err) {
      }
    }
    return legacyCopy(text, stage || document.body);
  }

  function buildContextMenu() {
    const menu = document.createElement("div");
    menu.className = "ctx-menu";
    menu.id = "ctxMenu";
    menu.hidden = true;
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", "图片操作");
    menu.innerHTML = CTX_ACTIONS.map(
      (item) =>
        '<button class="ctx-item" type="button" role="menuitem" tabindex="-1" data-action="' +
        esc(item.action) +
        '"><span class="ctx-icon" aria-hidden="true">' +
        item.icon +
        '</span><span class="ctx-label">' +
        esc(item.label) +
        "</span></button>"
    ).join("");
    document.body.appendChild(menu);
    return menu;
  }

  function imageTargetOf(node) {
    if (!node || node.nodeType !== 1) return null;
    const card = node.closest(".card");
    if (card && card.dataset.originalUrl) {
      return {
        url: card.dataset.originalUrl,
        title: card.dataset.imageTitle || "",
        anchor: card.querySelector(".card-open") || card
      };
    }
    const dialogImage = node.closest("#imageDialogImage");
    if (dialogImage && dialogImage.dataset.originalUrl) {
      return {
        url: dialogImage.dataset.originalUrl,
        title: dialogImage.dataset.imageTitle || "",
        // 图片本身不可聚焦，键盘焦点交回弹窗内的关闭按钮，避免落到 inert 的 body 上。
        anchor: el.imageDialogClose || dialogImage
      };
    }
    return null;
  }

  function focusQuietly(node) {
    if (!node) return;
    try {
      node.focus({ preventScroll: true });
    } catch (err) {
      node.focus();
    }
  }

  function contextPoint(event, anchor) {
    if (event.clientX || event.clientY) return { x: event.clientX, y: event.clientY };
    const rect = anchor && anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : null;
    return rect ? { x: rect.left, y: rect.bottom } : { x: CTX_MARGIN, y: CTX_MARGIN };
  }

  function openContextMenu(event, target) {
    const menu = el.ctxMenu;
    const host = el.imageDialog.open ? el.imageDialog : document.body;
    if (menu.parentNode !== host) host.appendChild(menu);

    context.url = target.url;
    context.title = target.title;
    context.anchor = target.anchor;
    menu.hidden = false;

    const point = contextPoint(event, target.anchor);
    const width = menu.offsetWidth;
    const height = menu.offsetHeight;
    const maxLeft = Math.max(CTX_MARGIN, window.innerWidth - CTX_MARGIN - width);
    const maxTop = Math.max(CTX_MARGIN, window.innerHeight - CTX_MARGIN - height);
    menu.style.left = Math.round(Math.min(Math.max(point.x, CTX_MARGIN), maxLeft)) + "px";
    menu.style.top = Math.round(Math.min(Math.max(point.y, CTX_MARGIN), maxTop)) + "px";

    const first = menu.querySelector(".ctx-item");
    if (first) focusQuietly(first);
  }

  function closeContextMenu(restoreFocus) {
    const menu = el.ctxMenu;
    if (!menu || menu.hidden) return;
    menu.hidden = true;
    const anchor = context.anchor;
    context.url = "";
    context.title = "";
    context.anchor = null;
    if (restoreFocus && anchor && document.contains(anchor)) focusQuietly(anchor);
  }

  async function runContextAction(action) {
    const target = { url: context.url, title: context.title };
    const stage = el.ctxMenu.parentNode || document.body;
    closeContextMenu(true);
    if (!target.url) return;

    if (action === "download") {
      try {
        await downloadOriginal(target.url);
        toast("原图下载已开始");
      } catch (err) {
        window.open(target.url, "_blank", "noopener,noreferrer");
        toast("无法直接下载，已在新窗口打开原图");
      }
      return;
    }

    const text = action === "copy-markdown" ? markdownOf(target) : target.url;
    if (await copyText(text, stage)) {
      toast(action === "copy-markdown" ? "已复制 Markdown" : "已复制图片 URL");
    } else {
      window.prompt("复制失败，请手动复制：", text);
    }
  }

  function moveMenuFocus(step) {
    const items = Array.prototype.slice.call(el.ctxMenu.querySelectorAll(".ctx-item"));
    if (!items.length) return;
    const current = items.indexOf(document.activeElement);
    const index =
      step === "first"
        ? 0
        : step === "last"
          ? items.length - 1
          : (current + step + items.length) % items.length;
    focusQuietly(items[index]);
  }

  function menuKeydown(event) {
    if (event.key === "Escape") {
      // 让 Esc 只关掉菜单：阻止事件继续冒泡并取消默认行为，模态弹窗因此不会一起关闭。
      event.preventDefault();
      event.stopPropagation();
      closeContextMenu(true);
      return;
    }
    if (event.key === "Tab") {
      closeContextMenu(true);
      return;
    }
    const moves = {
      ArrowDown: 1,
      ArrowUp: -1,
      Home: "first",
      End: "last"
    };
    if (!(event.key in moves)) return;
    event.preventDefault();
    moveMenuFocus(moves[event.key]);
  }

  function syncDetailFavorite() {
    const on = favorites.has(detail.row);
    $("detailUndo").hidden = on || undoFavoriteRow !== detail.row;
    if (library.isFavorites() && !detail.branch) {
      detail.rows = library.rows();
      detail.at = detail.rows.indexOf(detail.row);
      $("imagePosition").textContent = detail.at < 0 ? "不在收藏中" : (detail.at + 1) + "/" + detail.rows.length;
      $("prevImage").disabled = detail.at <= 0;
      $("nextImage").disabled = detail.at < 0 || detail.at >= detail.rows.length - 1;
    }
    $("detailFavorite").setAttribute("aria-label", on ? "取消收藏" : "收藏");
    $("detailFavorite").textContent = on ? "★ 已收藏" : "☆ 收藏";
    $("detailFavorite").setAttribute("aria-pressed", String(on));
  }

  function closeDetail(navigate = true) {
    if (!detail) return;
    if (detail.row === undoFavoriteRow) showFavoriteNotice();
    detail.controller.abort();
    if (detail.objectUrl) URL.revokeObjectURL(detail.objectUrl);
    detail = null;
    el.imageDialog.close();
    if (!navigate) return;
    if (origin && location.hash.startsWith("#m/")) history.go(-1 - (history.state?.detailDepth || 0));
    else if (!origin) {
      history.replaceState(null, "", "#library");
      applyRoute();
    } else origin = null;
  }

  function openDetail(row, trigger, fromRoute = false, explore = null) {
    if (!row) return;
    const { item, labels } = row;
    const data = imageCardData(item.url, item.title, labels);
    const url = data.originalUrl;
    if (typeof el.imageDialog.showModal !== "function") {
      window.open(url, "_blank", "noopener noreferrer");
      return;
    }
    if (trigger) {
      library.finishInput();
      origin = { hash: location.hash, scroll: window.scrollY, id: item.id, index: visibleRows.indexOf(row),
        random: trigger === el.randomBtn, pageSize: state.pageSize, browseSeed: history.state?.browseSeed };
    }
    if (!fromRoute && item.id) {
      const replacing = !explore && location.hash.startsWith("#m/") && !!detail;
      const saved = history.state || {};
      const detailDepth = explore ? (saved.detailDepth || 0) + 1 : replacing ? saved.detailDepth : 0;
      const branch = explore || (replacing ? saved.branch : null);
      history[replacing ? "replaceState" : "pushState"]({
        fromLibrary: origin, detailDepth, branch, setOrigin: saved.setOrigin
      }, "", "#m/" + item.id);
    }
    if (detail) {
      detail.controller.abort();
      if (detail.objectUrl) URL.revokeObjectURL(detail.objectUrl);
    }
    const branch = history.state?.branch;
    let rows = branch ? branch.map(id => catalog.byId.get(id)).filter(Boolean) : origin ? library.rows() : catalog.rows;
    if (!rows.includes(row) && row.sets.length) rows = catalog.setById.get(row.sets[0]).rows;
    const at = rows.indexOf(row);
    const current = { row, rows, at, branch, url, controller: new AbortController() };
    detail = current;
    $("imagePosition").textContent = at < 0 ? "" : (at + 1) + "/" + rows.length;
    $("prevImage").disabled = at <= 0;
    $("nextImage").disabled = at < 0 || at >= rows.length - 1;
    el.imageDialogTitle.textContent = item.title;
    el.imageDialogTitle.title = item.title;
    document.title = item.title + " · 奶-hub 表情详情";
    el.imageDialogOwner.textContent = data.sourceOwner;
    el.imageDialogOwner.href = data.sourceOwnerUrl || "#";
    el.imageDialogOwner.hidden = !data.sourceOwner;
    el.imageDialogSourceLink.href = data.sourceFile || "#";
    el.imageDialogSource.hidden = !data.sourceFile;
    $("openOriginal").href = url;
    el.imageDialogDownload.dataset.url = url;
    $("detailStatus").textContent = "";
    $("shareLink").hidden = true;
    $("shareCheck").hidden = true;
    $("shareCheck").open = false;
    $("copyImage").hidden = row.media !== "static" || !canCopyImage();
    $("imageDialogDownload").disabled = false;
    syncDetailFavorite();
    const links = window.LibraryRoute.tagLinks(row, catalog, state.pageSize);
    const tags = el.imageDialogTags;
    const primary = new Set([...(item.info?.keywords || []), ...(item.info?.aliases || [])]);
    const sorted = [...links].sort(([a], [b]) => Number(primary.has(b)) - Number(primary.has(a)));
    tags.innerHTML = sorted.map(([label, href]) =>
      '<a class="tag" href="' + esc(href) + '" aria-label="在图库中查找：' + esc(label) + '">' + esc(label) + '</a>').join("");
    tags.scrollTop = 0;
    tags.hidden = !sorted.length;
    if (sorted.length > 2) {
      const toggle = document.createElement("button");
      toggle.className = "btn tag-expand";
      const extra = [...tags.children].slice(2);
      function expand(show) {
        for (const tag of extra) tag.hidden = !show;
        toggle.textContent = show ? "收起" : "+" + extra.length + " 标签";
        toggle.setAttribute("aria-expanded", String(show));
        tags.scrollTop = show ? tags.scrollHeight : 0;
      }
      toggle.onclick = () => expand(extra[0].hidden);
      tags.append(toggle);
      expand(!!(fromRoute && history.state?.detailAnchor?.expanded));
    }
    $("detailLinks").open = false;
    const related = $("related");
    related.innerHTML = row.sets.map(id => {
      const set = catalog.setById.get(id);
      return '<a class="link" href="#set/' + esc(id) + '">' + esc(set.title) + ' · 全 ' + set.rows.length + ' 张 →</a>';
    }).join("");
    const switcher = $("pickSwitcher");
    switcher.replaceChildren();
    function group(title, hits) {
      if (!hits.length) return;
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = title;
      const cards = document.createElement("div");
      cards.className = "detail-picks";
      cards.id = "pickGroup" + switcher.childElementCount;
      button.setAttribute("aria-controls", cards.id);
      cards.hidden = !!switcher.childElementCount;
      button.setAttribute("aria-pressed", String(!cards.hidden));
      button.onclick = () => {
        for (const tab of switcher.children) {
          tab.setAttribute("aria-pressed", String(tab === button));
          $(tab.getAttribute("aria-controls")).hidden = tab !== button;
        }
      };
      switcher.append(button);
      related.append(cards);
      for (const { row: other } of hits) {
        const link = document.createElement("a");
        link.className = "link";
        link.href = "#m/" + other.item.id;
        const src = window.GhImg?.preview(other.item.url, other.charMeta.id, other.subId);
        if (src) {
          const image = new Image();
          image.alt = "";
          image.loading = "lazy";
          image.onerror = () => image.remove();
          image.src = src;
          link.append(image);
        }
        const label = document.createElement("span");
        label.textContent = other.item.title;
        link.title = other.item.title;
        link.append(label);
        link.onclick = event => {
          if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          openDetail(other, null, false, hits.map(hit => hit.row.item.id));
        };
        cards.append(link);
      }
    }
    const activeSet = origin?.hash.match(/^#set\/([^?]+)/)?.[1];
    group("同套作品", window.MemeSearch.related(catalog, row, 3, activeSet).map(row => ({ row })));
    group("相似表情", window.MemeSearch.similar(catalog, row));
    switcher.hidden = !switcher.childElementCount;
    if (switcher.childElementCount === 1) switcher.firstChild.disabled = true;
    related.hidden = !related.childElementCount;
    const tools = el.imageDialog.querySelector(".detail-tools");
    tools.scrollTop = 0;
    $("imagePosition").title = branch ? "当前推荐组" : "当前列表";
    if (branch && at >= 0) $("imagePosition").textContent = "推荐 " + (at + 1) + "/" + rows.length;
    loadDetailImage(current);
    if (!el.imageDialog.open) el.imageDialog.showModal();
    if (!el.imageDialog.contains(document.activeElement)) focusQuietly(el.imageDialogClose);
    if (fromRoute && history.state?.detailAnchor) {
      const anchor = history.state.detailAnchor;
      const target = [...el.imageDialog.querySelectorAll("a")].find(a => a.hash === anchor.hash);
      if (target) {
        const group = target.closest(".detail-picks");
        if (group?.hidden) switcher.querySelector('[aria-controls="' + group.id + '"]').click();
        focusQuietly(target);
      }
      tools.scrollTop = anchor.top;
      el.imageDialogTags.scrollTop = anchor.tagsTop || 0;
    }
    syncPetPause();
  }

  function loadDetailImage(current) {
    const { row, url } = current;
    current.original = undefined;
    $("copyImage").disabled = true;
    const { item, charMeta, subId } = row;
    // 切图后旧节点晚到的 load / error 不能改写新图的状态。
    const image = new Image();
    image.id = "imageDialogImage";
    image.hidden = true;
    el.imageDialogImage.replaceWith(image);
    el.imageDialogImage = image;
    image.dataset.originalUrl = url;
    image.dataset.imageTitle = item.title;
    image.alt = item.title;
    const preview = $("detailPreview");
    const cardImage = gridCard(visibleRows.indexOf(row))?.querySelector(".card-media img");
    const src = (cardImage && !cardImage.dataset.fallback && cardImage.currentSrc) ||
      window.GhImg?.preview(item.url, charMeta.id, subId);
    preview.hidden = !src;
    if (src) preview.src = src;
    else preview.removeAttribute("src");
    $("retryOriginal").hidden = true;
    el.imageDialogStatus.textContent = "正在加载原图…";
    el.imageDialogStatus.hidden = false;
    image.onload = () => {
      if (detail !== current) return;
      image.hidden = false;
      preview.hidden = true;
      el.imageDialogStatus.hidden = true;
      // 跨域图片可能能显示，但读不到用于分享、下载的文件。
      $("retryOriginal").hidden = current.original !== null;
    };
    image.onerror = () => {
      if (detail !== current || window.GhImg?.advance(image)) return;
      image.hidden = true;
      $("retryOriginal").hidden = false;
      el.imageDialogStatus.textContent = preview.hidden ? "原图加载失败" : "原图加载失败，当前为预览图";
      el.imageDialogStatus.hidden = false;
    };
    current.file = originalFile(url, current.controller.signal).catch(() => null);
    current.file.then(file => {
      if (detail !== current) return;
      current.original = file;
      if (file) {
        current.objectUrl = URL.createObjectURL(file);
        image.src = current.objectUrl;
        $("copyImage").disabled = file.type === "image/gif";
      } else {
        image.src = url;
        window.GhImg?.decorate(image);
        $("retryOriginal").hidden = false;
        if ($("shareCheck").hidden) showDetailStatus("未能读取文件。可重试，或点「查看原图」后保存。");
      }
      if (current.waitingToShare) {
        current.waitingToShare = false;
        const message = shareProblem(file);
        showDetailStatus(message || "原图已准备好，再点一次「分享原图」。", !!message);
      }
      if (!$("shareCheck").hidden) updateShareReport(current);
    });
  }

  function shareBlocked() {
    const policy = window.document?.permissionsPolicy || window.document?.featurePolicy;
    return policy?.features?.().includes("web-share") && policy.allowsFeature("web-share") === false;
  }

  // undefined 表示正在读取，null 表示读取失败。文件分享必须由用户点击直接触发。
  function shareProblem(file) {
    if (window.isSecureContext === false) {
      return "浏览器限制了当前连接的分享功能。请用 HTTPS 打开，或下载原图后发送。";
    }
    if (shareBlocked()) return "页面权限策略禁止系统分享。请下载原图后发送。";
    if (typeof navigator.share !== "function") return "浏览器未提供系统分享接口。请下载原图后发送。";
    if (typeof navigator.canShare !== "function") return "浏览器无法检测文件分享。请下载原图后发送。";
    if (file === undefined) return "正在准备原图…";
    if (!file) return "无法读取原图文件。请重试，或点「原图 ↗」打开后保存。";
    try {
      if (navigator.canShare({ files: [file] })) return "";
    } catch {}
    return "此浏览器无法直接分享这张图。请下载后以文件发送。";
  }

  const detailUrl = active => active.row.item.id
    ? new URL("#m/" + active.row.item.id, location.href).href
    : new URL(active.url, location.href).href;

  function updateShareReport(active) {
    const file = active.original;
    const hasShare = typeof navigator.share === "function";
    const canCheck = typeof navigator.canShare === "function";
    const check = payload => {
      if (!canCheck) return "无法检测";
      try { return navigator.canShare(payload) ? "支持" : "不支持"; }
      catch { return "检测失败"; }
    };
    const link = check({ url: detailUrl(active) });
    const image = file ? file.type + "，" + check({ files: [file] }) : file === null ? "读取失败" : "读取中";
    $("shareReport").textContent = [
      location.protocol.slice(0, -1).toUpperCase() + (window.isSecureContext ? " · 安全上下文" : " · 非安全上下文"),
      "navigator.share " + (hasShare ? "可用" : "未提供"),
      "navigator.canShare " + (canCheck ? "可用" : "未提供"),
      "链接分享 · " + link, "原图 · " + image,
      shareBlocked() ? "web-share 权限被禁用" : "",
      active.shareError ? "系统返回 · " + active.shareError : ""
    ].filter(Boolean).join("\n");
    $("shareLink").hidden = !window.isSecureContext || !hasShare || shareBlocked() || (canCheck && link !== "支持");
  }

  function showDetailStatus(message, report = false) {
    $("detailStatus").textContent = message;
    $("shareCheck").hidden = !report;
    $("shareCheck").open = false;
    $("shareLink").hidden = true;
    if (report) updateShareReport(detail);
    const tools = el.imageDialog.querySelector(".detail-tools");
    const bottom = $("detailStatus").parentElement.getBoundingClientRect().bottom;
    tools.scrollTop += Math.max(0, bottom - tools.getBoundingClientRect().bottom + 6);
  }

  function bindLibraryActions() {
    const step = delta => {
      if (detail && detail.at >= 0) openDetail(detail.rows[detail.at + delta]);
    };
    el.imageDialog.addEventListener("click", event => {
      const link = event.target.closest("#related a, #imageDialogTags a");
      if (!link || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      const detailAnchor = { hash: link.hash, top: el.imageDialog.querySelector(".detail-tools").scrollTop,
        expanded: !!el.imageDialogTags.querySelector('[aria-expanded="true"]'), tagsTop: el.imageDialogTags.scrollTop };
      history.replaceState({ ...history.state, detailAnchor }, "", location.href);
    }, true);
    $("prevImage").onclick = () => step(-1);
    $("nextImage").onclick = () => step(1);
    el.imageDialog.addEventListener("keydown", event => {
      if (!el.ctxMenu.hidden || event.target.matches("input,textarea,select")) return;
      if (event.key === "ArrowLeft") step(-1);
      if (event.key === "ArrowRight") step(1);
    });
    el.imageDialog.oncancel = event => {
      event.preventDefault();
      if ($("detailLinks").open) {
        $("detailLinks").open = false;
        focusQuietly($("detailLinks").querySelector("summary"));
      } else closeDetail();
    };
    el.imageDialog.addEventListener("click", event => {
      if (!event.target.closest("#detailLinks")) $("detailLinks").open = false;
    });
    $("detailFavorite").onclick = () => toggleFavorite(detail.row);
    $("detailPreview").onerror = () => { $("detailPreview").hidden = true; };
    $("retryOriginal").onclick = () => {
      openDetail(detail.row);
      focusQuietly(el.imageDialogClose);
    };
    $("detailLinks").ontoggle = () => {
      if ($("detailLinks").open) $("detailLinks").querySelector(".link-options").scrollIntoView({ block: "nearest", behavior: "instant" });
    };
    $("shareCheck").ontoggle = () => {
      if ($("shareCheck").open) $("shareCheck").scrollIntoView({ block: "nearest", behavior: "instant" });
    };
    $("detailUndo").querySelector("button").onclick = () => {
      if (detail?.row !== undoFavoriteRow) return;
      const restored = favorites.undo();
      undoFavoriteRow = null;
      $("favoriteNotice").hidden = true;
      library.refresh();
      syncDetailFavorite();
      showDetailStatus(restored ? "已恢复收藏" : "收藏已变更，请重新收藏");
      focusQuietly($("detailFavorite"));
    };
    $("copyLink").onclick = $("copyOriginal").onclick = async event => {
      const active = detail;
      const url = event.currentTarget.id === "copyOriginal" ? active.url : detailUrl(active);
      const copied = await copyText(url, el.imageDialog);
      if (detail === active) {
        $("detailLinks").open = !copied;
        showDetailStatus(copied ? "链接已复制" : "请手动复制 " + url);
        if (copied) focusQuietly($("detailLinks").querySelector("summary"));
      }
    };
    $("shareImage").onclick = $("shareLink").onclick = async event => {
      const active = detail;
      const link = event.currentTarget.id === "shareLink";
      active.shareError = "";
      if (!link) {
        const message = shareProblem(active.original);
        if (message) {
          active.waitingToShare = active.original === undefined && window.isSecureContext && !shareBlocked() &&
            typeof navigator.share === "function" && typeof navigator.canShare === "function";
          showDetailStatus(message, !active.waitingToShare);
          return;
        }
      }
      try {
        await navigator.share(link ? { url: detailUrl(active) } : { files: [active.original] });
        if (detail === active) showDetailStatus("");
      } catch (err) {
        if (detail !== active || err.name === "AbortError") return;
        active.shareError = err.name;
        showDetailStatus(link ? "分享链接失败，请复制链接。" : "无法调起文件分享，请下载原图后发送。", !link);
      }
    };
    $("copyImage").onclick = async () => {
      const active = detail;
      try {
        await copyImage(active.file);
        if (detail === active) showDetailStatus("已复制图片");
      } catch (err) {
        if (detail === active) showDetailStatus("复制图片失败，请下载原图或复制链接。");
      }
    };

    document.addEventListener("click", navigateSet);
    $("main").addEventListener("click", event => {
      const button = event.target.closest("[data-set-star]");
      if (button) toggleSet(button);
    });
    $("dismissFavorite").onclick = () => {
      const removed = undoFavoriteRow;
      const card = gridCard(visibleRows.indexOf(removed));
      undoFavoriteRow = null;
      $("favoriteNotice").hidden = true;
      if (removed && !removed.item) focusSetStar(removed);
      else focusQuietly(card?.querySelector("[data-favorite-toggle]") || el.resultCount);
    };
    $("undoFavorite").onclick = () => {
      const row = undoFavoriteRow;
      const restored = favorites.undo();
      undoFavoriteRow = null;
      $("favoriteNotice").hidden = true;
      library.refresh();
      syncSetStars();
      if (!restored) return;
      if (row && !row.item) {
        focusSetStar(row);
        return;
      }
      const card = row ? gridCard(visibleRows.indexOf(row)) : null;
      focusQuietly(card?.querySelector("[data-favorite-toggle]") || el.resultCount);
    };
    $("main").addEventListener("click", event => {
      if (event.target.id === "exportFavorites") saveBlob(new Blob([favorites.exportText()], { type: "application/json" }), "nai-favorites.json");
      if (event.target.id === "importFavorites") $("importFile").click();
    });
    $("importFile").onchange = async event => {
      const file = event.target.files[0];
      event.target.value = "";
      if (!file) return;
      if (file.size > 10 * 1024 * 1024) { toast("收藏文件过大"); return; }
      try {
        const plan = favorites.preview(await file.text());
        const summary = "新增 " + plan.added + " 张，其中待匹配 " + plan.unknown + " 张。重复 " + plan.duplicate + " 张，无效 " + plan.invalid + " 条。";
        const counts = summary + "\n专题新增 " + plan.setAdded + " 套，其中待匹配 " + plan.setUnknown + " 套。重复 " + plan.setDuplicate + " 套，无效 " + plan.setInvalid + " 条。";
        if (!plan.added && !plan.setAdded) { window.alert(counts); return; }
        if (!window.confirm(counts + "合并到本机收藏？")) return;
        plan.apply();
        if (plan.setAdded && !favorites.rows().length && !library.isSavedSets()) location.hash = "#favorites?tab=sets";
        else library.refresh();
        syncSetStars();
      } catch (err) { toast("收藏文件读取失败"); }
    };
    window.addEventListener("storage", event => {
      if (event.key !== "nai-favorites-v2" && event.key !== null) return;
      favorites.reload();
      syncSetStars();
      library.refresh();
      if (detail) syncDetailFavorite();
    });
  }

  function storageGet(key) {
    try {
      return localStorage.getItem(key);
    } catch (err) {
      return null;
    }
  }

  function storageSet(key, value) {
    try {
      localStorage.setItem(key, value);
    } catch (err) {
      return;
    }
  }

  function cycleTheme() {
    window.NaiTheme.cycle();
  }

  function formatStars(n) {
    return n >= 1000 ? (n / 1000).toFixed(1).replace(/\.0$/, "") + "k" : String(n);
  }

  // 优先读取站内缓存。静态预览和边缘接口异常时仍可直连 GitHub。
  async function loadStars() {
    const node = $("starCount");
    if (!node || !/^https?:$/.test(location.protocol)) return;
    const valid = n => Number.isSafeInteger(n) && n >= 0;
    function show(n) {
      node.textContent = formatStars(n);
      node.parentElement.setAttribute("aria-label", "GitHub 仓库，" + n + " 个 Star");
      $("mobileStarCount").textContent = "★ " + formatStars(n);
    }
    try {
      const cached = JSON.parse(storageGet("nai-stars") || "null");
      if (valid(cached?.n)) {
        show(cached.n);
        if (Date.now() - cached.at < 3600000) return;
      }
    } catch { /* 忽略损坏的本地缓存 */ }

    const api = CONFIG.repo.replace("https://github.com/", "https://api.github.com/repos/");
    const sources = /(^|\.)nai-hub\.com$/.test(location.hostname) ? ["/api/stars", api] : [api];
    for (const url of sources) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 4000);
      try {
        const res = await fetch(url, { signal: ctrl.signal });
        if (!res.ok) continue;
        const { stargazers_count: n } = await res.json();
        if (!valid(n)) continue;
        show(n);
        storageSet("nai-stars", JSON.stringify({ n, at: Date.now() }));
        return;
      } catch { /* 保留上次成功读取的数字 */ }
      finally { clearTimeout(timer); }
    }
  }

  function prefersReducedMotion() {
    return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  function countUp(node, target, delay, format) {
    if (!node) return Promise.resolve();
    const value = Number(target) || 0;
    const display = format ? (count) => count.toLocaleString("zh-CN") : String;
    const stats = node.closest(".hero-stats");
    const longest = Math.max(Number(stats.style.getPropertyValue("--digits-fit")), display(value).length);
    stats.style.setProperty("--digits-fit", String(longest));
    if (prefersReducedMotion()) { node.textContent = display(value); return Promise.resolve(); }
    const duration = 1200;
    const start = performance.now() + (delay || 0);
    node.textContent = "0";
    return new Promise((resolve) => {
      const step = (now) => {
        const t = Math.min(1, Math.max(0, (now - start) / duration));
        const eased = 1 - Math.pow(1 - t, 3);
        node.textContent = display(Math.round(value * eased));
        if (t < 1) requestAnimationFrame(step);
        else {
          node.textContent = display(value);
          resolve();
        }
      };
      requestAnimationFrame(step);
    });
  }

  function renderStats() {
    let items = 0;
    state.chars.forEach((char) => {
      items += char.total;
    });
    return Promise.all([
      countUp($("statItems"), items, 0),
      countUp($("statChars"), state.manifest.length, 120),
      countUp($("statSets"), catalog ? catalog.setById.size : 0, 240)
    ]);
  }

  function setupReveal() {
    const nodes = document.querySelectorAll(".reveal");
    if (!nodes.length) return;
    if (typeof IntersectionObserver !== "function") {
      nodes.forEach((node) => node.classList.add("is-visible"));
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          entry.target.classList.add("is-visible");
          observer.unobserve(entry.target);
        });
      },
      { threshold: 0.15, rootMargin: "0px 0px -40px 0px" }
    );
    nodes.forEach((node, i) => {
      node.style.setProperty("--d", (i % 5) * 70 + "ms");
      observer.observe(node);
    });
  }

  function syncPetPause() {
    if (!window.NaiPet) return;
    const modalOpen = el.imageDialog.open || el.uploadDialog.open || $("filterDialog").open;
    window.NaiPet.setPaused(modalOpen);
  }

  function syncPetButton() {
    const off = !window.NaiPet || window.NaiPet.isHidden();
    document.querySelectorAll("[data-pet-toggle]").forEach((node) => {
      node.classList.toggle("is-on", !off);
      node.setAttribute("aria-pressed", String(!off));
      node.title = off ? "唤出奶蛙桌宠" : "让奶蛙躲起来";
    });
  }

  function togglePet() {
    if (!window.NaiPet) return;
    if (window.NaiPet.isHidden()) window.NaiPet.show();
    else window.NaiPet.hide();
    syncPetButton();
    toast(window.NaiPet.isHidden() ? "奶蛙躲起来了" : "奶蛙出来了");
  }

  function loadPetSheet() {
    if (!petSheetReady) petSheetReady = (async () => {
      const pet = await fetchJSON(CONFIG.petData);
      if (!pet || !pet.sheet || !Array.isArray(pet.animations) || !pet.animations.some((item) => item && item.id === "idle")) return null;
      petAnimationData = pet;
      const preview = window.GhImg && window.GhImg.compressedAsset ? window.GhImg.compressedAsset(pet.sheet) : pet.sheet;
      const image = await loadHomeImage(pet.sheet, preview);
      return image ? { pet, image } : null;
    })().catch(() => null);
    return petSheetReady;
  }

  async function startPet() {
    if (!window.NaiPet) return false;
    const loaded = await loadPetSheet();
    if (!loaded) return false;
    const { pet, image } = loaded;
    const narrow = (window.innerWidth || 1024) < 600;
    window.NaiPet.start({
      sheet: image.src,
      frameWidth: pet.frameWidth,
      frameHeight: pet.frameHeight,
      columns: pet.columns,
      rows: pet.rows,
      animations: pet.animations,
      size: Math.round((Number(pet.size) || 104) * (narrow ? 0.9 : 1)),
      cheerSrc: EASTER_EGG.fallbackSrc,
      stopVoice: stopVoice,
      // 台词跟着当前角色走：奶蛙页说奶蛙话，奶蛋页只会“安~迪~”。
      lines: voiceSources,
      play: playVoiceSrc,
      onHide: syncPetButton
    });
    syncPetButton();
    syncPetPause();
    return true;
  }

  function voiceSources() {
    const char = currentChar() || [...state.chars.values()].find(entry => entry.voice.length);
    return char?.voice || [];
  }

  function stopVoice() {
    window.NaiPortal?.reset();
    voiceRequest += 1;
    clearTimeout(voiceStopTimer);
    voiceStopTimer = 0;
    voicePlaying = "";
    if (voiceSource) {
      try { voiceSource.stop(); } catch (err) {}
      voiceSource.disconnect();
      voiceSource = null;
    }
    if (voiceAudio) {
      try {
        voiceAudio.pause();
      } catch (err) {
      }
    }
    voiceEnded = null;
  }

  function preloadVoice(src) {
    if (voiceBuffers.has(src)) return voiceBuffers.get(src);
    const context = getVoiceContext();
    const media = () => {
      if (typeof Audio !== "function") return null;
      const audio = new Audio(src);
      audio.preload = "auto";
      audio.volume = EASTER_EGG.volume;
      audio.load();
      voiceMedia.set(src, audio);
      return new Promise((resolve) => {
        const complete = () => {
          clearTimeout(timer);
          audio.removeEventListener("canplaythrough", complete);
          audio.removeEventListener("error", complete);
          resolve(null);
        };
        const timer = setTimeout(complete, 5000);
        audio.addEventListener("canplaythrough", complete);
        audio.addEventListener("error", complete);
        if (audio.readyState >= 4) complete();
      });
    };
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    const ready = context ? fetch(src, { signal: controller.signal }).then((response) => {
      if (!response.ok) throw new Error("HTTP " + response.status);
      return response.arrayBuffer();
    }).then((bytes) => context.decodeAudioData(bytes)).catch(media).finally(() => clearTimeout(timer)) : Promise.resolve(media());
    if (!context) clearTimeout(timer);
    voiceBuffers.set(src, ready);
    return ready;
  }

  function finishVoice() {
    const complete = voiceEnded;
    stopVoice();
    if (complete) complete();
  }

  // 把声卡的输出时间映射回音频时间轴。缺少输出时间戳时用浏览器报告的延迟估计。
  function voiceClock(context, start) {
    let elapsed = 0;
    return () => {
      if (context.state !== "running") return elapsed;
      const stamp = context.getOutputTimestamp?.();
      const output = stamp?.performanceTime > 0
        ? stamp.contextTime + (performance.now() - stamp.performanceTime) / 1000
        : context.currentTime - (context.baseLatency || 0) - (context.outputLatency || 0);
      elapsed = Math.max(elapsed, (Math.min(output, context.currentTime) - start) * 1000);
      return elapsed;
    };
  }

  async function playVoiceSrc(src, onEnded, duration, onStart) {
    if (!src || typeof Audio !== "function") {
      if (typeof onEnded === "function") onEnded();
      return false;
    }
    stopVoice();
    const request = voiceRequest;
    const segmentDuration = Number(duration) > 0 ? Number(duration) : 0;
    voicePlaying = src;
    voiceEnded = typeof onEnded === "function" ? onEnded : null;
    resumeVoiceAudio();
    const buffer = await preloadVoice(src);
    if (voiceResumePromise) await voiceResumePromise;
    if (request !== voiceRequest) return;
    const context = getVoiceContext();
    if (buffer && context && context.state === "running") {
      const source = context.createBufferSource();
      const gain = context.createGain();
      source.buffer = buffer;
      gain.gain.value = EASTER_EGG.volume;
      source.connect(gain);
      gain.connect(context.destination);
      voiceSource = source;
      const start = context.currentTime;
      const length = segmentDuration ? Math.min(segmentDuration, buffer.duration) : buffer.duration;
      const clock = voiceClock(context, start);
      source.onended = () => {
        source.disconnect();
        gain.disconnect();
        if (request !== voiceRequest) return;
        voiceSource = null;
        // 节点已完成渲染时，输出设备还有一小段缓冲。
        const remaining = onStart ? length * 1000 - clock() : 0;
        if (remaining <= 0) finishVoice();
        else voiceStopTimer = window.setTimeout(() => {
          if (request === voiceRequest) finishVoice();
        }, remaining);
      };
      source.start(start, 0, length);
      onStart?.(clock);
      return true;
    }
    if (voiceAudioSrc !== src) {
      voiceAudio = voiceMedia.get(src) || new Audio(src);
      voiceAudio.volume = EASTER_EGG.volume;
      voiceAudio.addEventListener("ended", () => {
        if (voicePlaying === src && voiceAudio.ended) finishVoice();
      });
      voiceAudioSrc = src;
    }
    try {
      voiceAudio.currentTime = 0;
      await voiceAudio.play();
      if (request !== voiceRequest) return;
      onStart?.(() => voiceAudio.currentTime * 1000);
      if (segmentDuration) {
        // 音频可能在缓冲，按实际播放进度判断片段是否结束。
        const checkSegment = () => {
          if (request !== voiceRequest) return;
          const remaining = segmentDuration - voiceAudio.currentTime;
          if (remaining <= 0 || voiceAudio.ended) finishVoice();
          else voiceStopTimer = window.setTimeout(checkSegment, Math.max(10, remaining * 1000));
        };
        checkSegment();
      }
      return true;
    } catch (err) {
      if (request !== voiceRequest) return;
      const complete = voiceEnded;
      stopVoice();
      if (complete) complete();
      return false;
    }
  }

  function easterEggSource() {
    const sources = voiceSources();
    if (!sources.length) return EASTER_EGG.fallbackSrc;
    return sources[Math.floor(Math.random() * sources.length)].src;
  }

  // 彩蛋：不弹提示，不打断正在播放的语音，播放失败也保持静默。
  function playEasterEgg() {
    if (voicePlaying) return;
    playVoiceSrc(easterEggSource());
  }

  // 原生 dialog 的遮罩和面板内边距共用事件目标。按下和松开都在外侧才取消。
  function onBackdrop(dialog, dismiss) {
    function outside(event) {
      if (event.target !== dialog) return false;
      const rect = dialog.getBoundingClientRect();
      return event.clientX < rect.left || event.clientX >= rect.right ||
        event.clientY < rect.top || event.clientY >= rect.bottom;
    }
    let startedOutside = false;
    dialog.addEventListener("pointerdown", event => {
      startedOutside = event.isPrimary && event.button === 0 && outside(event);
    });
    dialog.addEventListener("pointercancel", () => { startedOutside = false; });
    dialog.addEventListener("click", event => {
      const shouldClose = startedOutside && outside(event);
      startedOutside = false;
      if (shouldClose) dismiss();
    });
  }

  function bindEvents() {
    window.addEventListener("hashchange", applyRoute);
    window.addEventListener("popstate", () => {
      if (history.state?.upload) { openUploadDialog(); return; }
      if (!el.uploadDialog.open) return;
      // 返回只关闭弹窗，上传中由用户选择是否停止。
      if (uploadState.uploading || (uploadState.entries.some(entry => entry.status === "pending") &&
          !window.confirm("关闭后会清空待上传的选择。确定关闭吗？"))) {
        history.pushState({ ...history.state, upload: true }, "", location.href);
        if (uploadState.uploading) {
          el.uploadSelection.textContent = "上传进行中，请先停止上传再关闭。";
          focusQuietly(el.uploadStop);
        }
        return;
      }
      closeUploadDialog();
    });

    document.querySelectorAll("[data-upload-trigger]").forEach((button) => {
      button.addEventListener("click", openUploadDialog);
    });
    $("filterDialog").addEventListener("toggle", syncPetPause);
    onBackdrop($("filterDialog"), () => $("closeFilters").click());
    el.uploadChoose.addEventListener("click", () => el.uploadInput.click());
    el.uploadInput.addEventListener("change", selectUploadFiles);
    el.uploadSubmit.addEventListener("click", startUpload);
    el.uploadStop.addEventListener("click", () => uploadState.request?.abort());
    el.uploadCancel.addEventListener("click", closeUploadDialog);
    el.uploadDialogClose.addEventListener("click", closeUploadDialog);
    el.uploadDialog.addEventListener("cancel", (event) => {
      if (uploadState.uploading) event.preventDefault();
    });
    onBackdrop(el.uploadDialog, closeUploadDialog);
    el.uploadList.addEventListener("click", (event) => {
      const button = event.target.closest("[data-upload-remove]");
      if (!button || uploadState.uploading) return;
      const index = Number(button.dataset.uploadRemove);
      const entry = uploadState.entries[index];
      if (entry.preview) URL.revokeObjectURL(entry.preview);
      uploadState.entries.splice(index, 1);
      renderUploadList();
      summarizeUpload();
      const controls = [...el.uploadList.querySelectorAll("[data-upload-remove]")];
      const next = controls.find(node => Number(node.dataset.uploadRemove) >= index) || controls.at(-1);
      focusQuietly(next || el.uploadChoose);
    });
    el.uploadDialog.addEventListener("close", () => {
      if (history.state?.upload) history.back();
      releaseUploadFiles();
      el.uploadInput.value = "";
      el.uploadCancel.textContent = "取消";
      renderUploadList();
      setUploadProgress(0, 0, 0, "等待选择图片");
    });

    el.mobileMenuToggle.addEventListener("click", () => setMobileMenu(el.mobileNav.hidden));
    document.addEventListener("focusin", event => {
      if (!el.mobileNav.hidden && !el.mobileNav.contains(event.target) && event.target !== el.mobileMenuToggle) setMobileMenu(false);
    });
    el.mobileNav.addEventListener("click", (event) => {
      if (event.target.closest("a")) setMobileMenu(false);
    });
    document.addEventListener("pointerdown", (event) => {
      if (!el.mobileNav.hidden && !el.mobileNav.contains(event.target) && !el.mobileMenuToggle.contains(event.target)) setMobileMenu(false);
    });
    window.matchMedia("(max-width: 1011px)").addEventListener("change", () => setMobileMenu(false));

    el.grid.addEventListener(
      "error",
      (event) => {
        const img = event.target;
        if (!img || img.tagName !== "IMG") return;
        if (window.GhImg && window.GhImg.advance(img)) return;
        if (img.dataset.fallback) {
          markBroken(img);
          return;
        }
        img.dataset.fallback = "1";
        img.src = window.GhImg && window.GhImg.compressedAsset
          ? window.GhImg.compressedAsset(CONFIG.fallback)
          : CONFIG.fallback;
      },
      true
    );

    el.grid.addEventListener(
      "load",
      (event) => {
        const img = event.target;
        if (img && img.tagName === "IMG") img.classList.add("is-loaded");
      },
      true
    );

    el.grid.addEventListener("click", async (event) => {
      const copy = event.target.closest(".card-copy");
      if (copy) {
        if (copy.hasAttribute("aria-busy")) return;
        copy.setAttribute("aria-busy", "true");
        copy.textContent = "复制中…";
        try {
          await copyImage(originalFile(copy.closest(".card").dataset.originalUrl));
          toast("已复制图片");
        } catch {
          toast("复制失败，请下载原图");
        } finally {
          copy.removeAttribute("aria-busy");
          copy.textContent = "复制图片";
        }
        return;
      }
      const favoriteButton = event.target.closest("[data-favorite-toggle]");
      if (favoriteButton) {
        toggleFavorite(visibleRows[favoriteButton.closest(".card").dataset.index]);
        return;
      }
      const link = event.target.closest(".download-btn");
      if (link) {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        try {
          await downloadOriginal(link.href);
          toast("原图下载已开始");
        } catch (err) {
          window.open(link.href, "_blank", "noopener,noreferrer");
          toast("无法直接下载，已在新窗口打开原图");
        }
        return;
      }
      const openButton = event.target.closest(".card-open");
      if (openButton) openDetail(visibleRows[openButton.closest(".card").dataset.index], openButton);
    });

    document.addEventListener("contextmenu", (event) => {
      if (event.pointerType === "touch" || event.sourceCapabilities?.firesTouchEvents ||
        (!event.pointerType && window.matchMedia("(pointer: coarse)").matches)) return;
      const target = imageTargetOf(event.target);
      if (target) {
        event.preventDefault();
        openContextMenu(event, target);
        return;
      }
      if (Math.random() < EASTER_EGG.chance) playEasterEgg();
    });

    document.querySelectorAll("[data-pet-toggle]").forEach((node) => {
      node.addEventListener("click", togglePet);
    });

    [el.imageDialog, el.uploadDialog, $("filterDialog")].forEach((dlg) => {
      dlg.addEventListener("close", syncPetPause);
    });

    el.ctxMenu.addEventListener("click", (event) => {
      const item = event.target.closest(".ctx-item");
      if (item) runContextAction(item.dataset.action);
    });

    el.ctxMenu.addEventListener("keydown", menuKeydown);

    document.addEventListener(
      "pointerdown",
      (event) => {
        if (!el.ctxMenu.hidden && !el.ctxMenu.contains(event.target)) closeContextMenu(false);
      },
      true
    );

    document.addEventListener("scroll", () => closeContextMenu(false), true);
    window.addEventListener("resize", () => closeContextMenu(false));
    window.addEventListener("blur", () => closeContextMenu(false));

    el.imageDialogClose.addEventListener("click", () => closeDetail());
    el.imageDialogDownload.addEventListener("click", async (event) => {
      event.preventDefault();
      const active = detail;
      const url = el.imageDialogDownload.dataset.url;
      if (!url || url === "#") return;
      el.imageDialogDownload.disabled = true;
      showDetailStatus("正在准备下载…");
      try {
        await downloadOriginal(url);
        if (detail === active) showDetailStatus("原图下载已开始");
      } catch (err) {
        if (detail === active) showDetailStatus("下载受限，请点「查看原图」后长按或右键保存。");
      } finally {
        if (detail === active) el.imageDialogDownload.disabled = false;
      }
    });
    onBackdrop(el.imageDialog, closeDetail);
    el.imageDialog.addEventListener("close", () => {
      if (el.imageDialog.open) return;
      closeContextMenu(false);
      if (el.ctxMenu.parentNode !== document.body) document.body.appendChild(el.ctxMenu);
      $("detailPreview").removeAttribute("src");
      el.imageDialogImage.removeAttribute("src");
      el.imageDialogImage.removeAttribute("data-original-url");
      el.imageDialogImage.removeAttribute("data-image-title");
      el.imageDialogSource.hidden = true;
      el.imageDialogOwner.textContent = "";
      el.imageDialogOwner.hidden = true;
      el.imageDialogOwner.removeAttribute("href");
      el.imageDialogSourceLink.removeAttribute("href");
      delete el.imageDialogDownload.dataset.url;
      delete el.imageDialogImage._gh;
      el.imageDialogImage.hidden = true;
      el.imageDialogStatus.textContent = "正在加载原图…";
      el.imageDialogStatus.hidden = true;
    });

    el.retryBtn.addEventListener("click", () => location.reload());
    el.themeToggle.addEventListener("click", cycleTheme);
    $("mobileTheme").addEventListener("click", cycleTheme);
    $("retryPartial").onclick = () => location.reload();

    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !el.mobileNav.hidden) {
        setMobileMenu(false);
        focusQuietly(el.mobileMenuToggle);
      }
      if (el.uploadDialog.open || el.imageDialog.open || $("filterDialog").open) return;
      const tag = document.activeElement && document.activeElement.tagName;
      const searchField = $("discover").hidden ? el.searchInput : $("discoverSearch");
      if (event.key === "/" && searchField?.offsetWidth && document.documentElement.dataset.view === "library" && !$("filterDialog").open && tag !== "INPUT" && tag !== "TEXTAREA" && tag !== "SELECT") {
        event.preventDefault();
        searchField.focus();
        searchField.select();
      }
    });
  }

  function getVoiceContext() {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return null;
    try {
      if (!voiceContext) voiceContext = new AudioContextClass();
      return voiceContext;
    } catch (err) {
      return null;
    }
  }

  function resumeVoiceAudio() {
    const context = getVoiceContext();
    if (!context || context.state !== "suspended" || voiceResumePromise) return;
    voiceResumePromise = context.resume().catch(() => {}).finally(() => {
      voiceResumePromise = null;
    });
  }

  function waitForImage(image, timeout) {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (loaded) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        image.removeEventListener("load", onLoad);
        image.removeEventListener("error", onError);
        if (loaded && typeof image.decode === "function") image.decode().catch(() => {}).then(() => resolve(true));
        else resolve(loaded);
      };
      const onLoad = () => finish(true);
      const onError = () => {
        // 表情图的 error 捕获处理会继续尝试代理或本地占位图。
        if (!image.isConnected || image.dataset.fallback) finish(false);
      };
      const timer = setTimeout(() => finish(false), timeout);
      image.addEventListener("load", onLoad);
      image.addEventListener("error", onError);
      if (image.complete && image.naturalWidth > 0) finish(true);
    });
  }

  function paintMenuSpriteFrame(node, frame) {
    const sprite = menuSpriteFrames.get(node);
    if (!sprite) {
      node.style.backgroundPosition = (frame / 7 * 100) + "% 0";
      return;
    }
    const padding = 6;
    const sourceWidth = sprite.frameWidth - padding * 2;
    sprite.context.clearRect(0, 0, sprite.canvas.width, sprite.canvas.height);
    sprite.context.drawImage(
      sprite.image,
      frame * sprite.frameWidth + padding,
      0,
      sourceWidth,
      sprite.image.naturalHeight,
      0,
      0,
      sprite.canvas.width,
      sprite.canvas.height
    );
  }

  function loadHomeImage(source, preview) {
    if (homeImages.has(source)) return homeImages.get(source);
    const loading = (async () => {
      let cached = window.GhImg && window.GhImg.cachedAsset ? await window.GhImg.cachedAsset(source) : null;
      if (!cached && !preview && window.GhImg && window.GhImg.cachedAsset && window.GhImg.cacheAsset) {
        if (await window.GhImg.cacheAsset(source)) cached = await window.GhImg.cachedAsset(source);
      }
      const urls = Array.from(new Set([cached, preview, source].filter(Boolean)));
      for (const url of urls) {
        const image = new Image();
        image.src = url;
        if (await waitForImage(image, 8000)) return image;
      }
      homeImages.delete(source);
      return null;
    })();
    homeImages.set(source, loading);
    return loading;
  }

  function preloadHeroImages() {
    const nodes = Array.from(document.querySelectorAll(".hero-visual [data-art]"));
    const images = nodes.map(async (node) => {
      let image;
      if (node.dataset.art === "pet-sheet") {
        const loaded = await loadPetSheet();
        image = loaded && loaded.image;
      } else {
        const source = node.dataset.art;
        if (!source) return false;
        image = await loadHomeImage(source);
      }
      if (!image) return false;
      if (!node.matches(".hero-art-games, .hero-art-tools")) {
        node.style.backgroundImage = 'url("' + image.src.replace(/"/g, "%22") + '")';
      }
      if (node.matches(".hero-art-games, .hero-art-tools")) {
        const canvas = document.createElement("canvas");
        canvas.className = "hero-art-canvas";
        canvas.width = Math.round(image.naturalWidth / 8);
        canvas.height = image.naturalHeight;
        const context = canvas.getContext("2d");
        if (!context) return false;
        node.style.backgroundImage = "none";
        node.replaceChildren(canvas);
        menuSpriteFrames.set(node, { canvas, context, image, frameWidth: image.naturalWidth / 8 });
        paintMenuSpriteFrame(node, 0);
      }
      return true;
    });
    return Promise.all(images).then((results) => results.every(Boolean));
  }

  async function init() {
    document.addEventListener("visitor-stats-loaded", (event) => {
      const stats = event.detail || {};
      countUp($("statVisitors"), stats.visitors, 0, true);
      countUp($("statViews"), stats.views, 120, true);
    });
    ICONS.hydrate(document);
    el.searchInput = $("searchInput");
    el.grid = $("grid");
    el.pagerBottom = $("pagerBottom");
    el.resultCount = $("resultCount");
    el.errorState = $("errorState");
    el.errorMsg = $("errorMsg");
    el.retryBtn = $("retryBtn");
    el.toast = $("toast");
    el.themeToggle = $("themeToggle");
    el.mobileMenuToggle = $("mobileMenuToggle");
    el.mobileNav = $("mobileNav");
    el.randomBtn = $("randomBtn");
    el.uploadDialog = $("uploadDialog");
    el.uploadDialogClose = $("uploadDialogClose");
    el.uploadChoose = $("uploadChoose");
    el.uploadInput = $("uploadInput");
    el.uploadSelection = $("uploadSelection");
    el.uploadList = $("uploadList");
    el.uploadProgressStatus = $("uploadProgressStatus");
    el.uploadProgressCount = $("uploadProgressCount");
    el.uploadProgressTrack = $("uploadProgressTrack");
    el.uploadProgressBar = $("uploadProgressBar");
    el.uploadSubmit = $("uploadSubmit");
    el.uploadStop = $("uploadStop");
    el.uploadCancel = $("uploadCancel");
    el.imageDialog = $("imageDialog");
    el.imageDialogTitle = $("imageDialogTitle");
    el.imageDialogTags = $("imageDialogTags");
    el.imageDialogSource = $("imageDialogSource");
    el.imageDialogOwner = $("imageDialogOwner");
    el.imageDialogSourceLink = $("imageDialogSourceLink");
    el.imageDialogDownload = $("imageDialogDownload");
    el.imageDialogImage = $("imageDialogImage");
    el.imageDialogStatus = $("imageDialogStatus");
    el.imageDialogClose = $("imageDialogClose");
    el.ctxMenu = buildContextMenu();

    applyRepoLinks();
    window.NaiTheme.init();
    document.addEventListener("nai-theme-change", (event) => {
      toast("已切换主题：" + event.detail.name);
    });

    if (window.GhImg) {
      window.GhImg.configure({ repo: CONFIG.repo });
      window.GhImg.start();
    }
    bindEvents();
    setupReveal();
    document.querySelectorAll(".hero-tile").forEach(tile => {
      tile.addEventListener("click", () => toast(tile.querySelector(".hero-label").textContent + "正在开发中"));
    });
    loadStars();
    startPet().catch(() => false);
    applyRoute();
    loadLibrary();
  }

  let portalReady = false;
  function preparePortal() {
    if (portalReady) return;
    portalReady = true;
    preloadHeroImages().catch(() => false);
    window.NaiPortal.mount({
      portrait: $("talkToFrog"), voices: () => state.coverVoices, stopVoice, playVoiceSrc,
      paintMenuSpriteFrame, petData: () => petAnimationData
    });
  }

  function setCoverVoices(lines) {
    state.coverVoices = lines;
    const caption = $("coverVoice");
    if (caption.hasAttribute("aria-busy")) {
      caption.removeAttribute("aria-busy");
      caption.textContent = lines.length ? "戳我一下！" : "今天失声了…";
    }
    return lines;
  }

  async function loadLibrary() {
    el.grid.innerHTML = skeletonMarkup(8);
    try {
      const optional = async path => fetchJSON(CONFIG.dataBase + path).catch(() => {
        state.partial = true;
        return {};
      });
      const [manifest, tagDimensions, facets, sets] = await Promise.all([
        fetchJSON(CONFIG.dataBase + "manifest.json"), fetchJSON(CONFIG.tagDimensions),
        optional("catalog/facets.json"), optional("catalog/sets.json")
      ]);
      if (!Array.isArray(manifest) || !manifest.length) throw new Error("角色清单为空");
      state.manifest = manifest;
      state.tagDimensions = tagDimensions;
      // 封面使用清单中首个配有语音的角色，避免受上一次图库筛选或响应顺序影响。
      const lead = manifest.find(meta => meta.voice);
      const leadVoice = loadVoice(lead).then(setCoverVoices);
      const loaded = await Promise.all(manifest.map(loadChar));
      loaded.forEach(char => state.chars.set(char.meta.id, char));
      catalog = window.MemeSearch.catalog(loaded, facets.dimensions, sets.sets, facets.minCount);
      catalog.setsUnavailable = !Array.isArray(sets.sets);
      if (catalog.setsUnavailable) {
        state.partial = true;
        $("loadNotice").firstChild.textContent = "专题列表没加载出来，请重试。";
      }
      if (state.partial && !catalog.rows.length) throw new Error("表情文件加载失败");
      $("loadNotice").hidden = !state.partial;
      let storage;
      try { storage = window.localStorage; } catch (err) { storage = null; }
      favorites = window.NaiFavorites.create(storage, catalog.rows, url =>
        window.GhImg.sourceDetails(url)?.url || url, catalog.setById);
      const storedSize = Number(storageGet("nai-page-size"));
      library = window.NaiLibrary.create({
        index: catalog, favorites, renderCards, openDetail, announce: toast, esc,
        preferredSize: PAGE_SIZES.includes(storedSize) ? storedSize : DEFAULT_PAGE_SIZE,
        saveSize: size => storageSet("nai-page-size", String(size))
      });
      bindLibraryActions();
      applyRoute();
      renderStats();
      loaded.forEach(async char => {
        const meta = voiceMetaFor(char.meta, manifest);
        char.voice = await (meta === lead ? leadVoice : loadVoice(meta));
      });
    } catch (err) {
      if (!state.coverVoices) setCoverVoices([]);
      el.grid.innerHTML = "";
      $("results").hidden = true;
      el.errorState.hidden = false;
      el.errorMsg.textContent = "数据加载失败：" + err.message;
    }
  }

  document.addEventListener("DOMContentLoaded", init);
})();
