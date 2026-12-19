const assert = require("assert");
const fs = require("fs");
const vm = require("vm");

const source = fs.readFileSync("assets/js/app.js", "utf8").replace(
  'document.addEventListener("DOMContentLoaded", init);',
  "window.resources = { fetchJSON, loadHomeImage, loadPetSheet, originalFile, fileExtension, onBackdrop, copyImage, shareProblem, pagerMarkup };"
);

function setup(fetch, extra = {}) {
  const timers = new Set();
  const context = {
    window: {}, fetch, AbortController,
    setTimeout(callback, delay) {
      const timer = setTimeout(callback, delay === 10000 ? delay : 0);
      timers.add(timer);
      return timer;
    },
    clearTimeout(timer) { timers.delete(timer); clearTimeout(timer); },
    ...extra
  };
  vm.runInNewContext(source, context);
  return { ...context.window.resources, timers };
}

(async () => {
  const merged = setup().pagerMarkup(1, 8, 128, 1, 32);
  assert.match(merged, /aria-current="page"[^>]*>1–2</);
  assert.doesNotMatch(merged, /data-page="[12]"/, "expanded pages are already in view");
  assert.match(merged, /data-page="3"/);
  assert.match(setup().pagerMarkup(3, 4, 53, 33, 53), />3–4<\/span>/);
  const events = {};
  const dialog = {
    addEventListener(name, handler) { events[name] = handler; },
    getBoundingClientRect: () => ({ left: 400, right: 800, top: 0, bottom: 600 })
  };
  let dismissed = 0;
  setup().onBackdrop(dialog, () => dismissed++);
  const pointer = clientX => ({ target: dialog, isPrimary: true, button: 0, clientX, clientY: 120 });
  events.pointerdown(pointer(402));
  events.click(pointer(402));
  events.pointerdown(pointer(500));
  events.click(pointer(100));
  events.pointerdown(pointer(100));
  events.click(pointer(410));
  events.pointerdown(pointer(100));
  events.pointercancel();
  events.click(pointer(100));
  assert.strictEqual(dismissed, 0, "padding, drags across the edge and cancelled gestures keep the panel open");
  events.pointerdown(pointer(100));
  events.click(pointer(100));
  assert.strictEqual(dismissed, 1, "a backdrop click dismisses once");

  let requests = 0;
  const recovered = setup(async () => {
    requests += 1;
    if (requests === 1) throw new TypeError("Failed to fetch");
    return { ok: true, json: async () => ({ ready: true }) };
  });
  assert.strictEqual((await recovered.fetchJSON("retry.json")).ready, true);
  assert.strictEqual(requests, 2, "a transient network failure should recover");
  await recovered.fetchJSON("retry.json");
  assert.strictEqual(requests, 2, "successfully loaded JSON should be reused");

  for (const failure of ["network", "http", "json", "timeout"]) {
    let attempts = 0;
    const broken = setup(async () => {
      attempts += 1;
      if (failure === "network") throw new TypeError("Failed to fetch");
      if (failure === "timeout") throw Object.assign(new Error("Aborted"), { name: "AbortError" });
      return {
        ok: failure !== "http", status: 404,
        json: async () => { throw new SyntaxError("Invalid JSON"); }
      };
    });
    await assert.rejects(broken.fetchJSON(`${failure}.json`));
    assert.strictEqual(attempts, failure === "network" ? 3 : 1, "retries must be bounded and limited to temporary network failures");
  }

  function imageLoader(cachedUrl, failures = [], persist = false) {
    const requested = [];
    const cacheReads = [];
    const downloads = [];
    let configRequests = 0;
    class Image {
      constructor() { this.listeners = new Map(); this.complete = false; this.naturalWidth = 0; }
      set src(url) {
        this.url = url;
        requested.push(url);
        queueMicrotask(() => {
          this.complete = true;
          this.naturalWidth = failures.includes(url) ? 0 : 1536;
          const callback = this.listeners.get(this.naturalWidth ? "load" : "error");
          if (callback) callback();
        });
      }
      get src() { return this.url; }
      addEventListener(name, callback) { this.listeners.set(name, callback); }
      removeEventListener(name) { this.listeners.delete(name); }
      decode() { return Promise.resolve(); }
    }
    const resources = setup(async () => {
      configRequests++;
      return { ok: true, json: async () => ({ sheet: "assets/pet/shared.webp", animations: [{ id: "idle" }] }) };
    }, {
      Image,
      window: { GhImg: {
        cachedAsset: async (source) => { cacheReads.push(source); return cachedUrl; },
        compressedAsset: () => "assets/pet/shared-compressed.webp",
        ...(persist ? { cacheAsset: async (source) => {
          downloads.push(source);
          cachedUrl = "blob:downloaded";
          return true;
        } } : {})
      } }
    });
    return { ...resources, requested, cacheReads, downloads, configRequests: () => configRequests };
  }

  const cold = imageLoader(null);
  const [pet, other] = await Promise.all([cold.loadPetSheet(), cold.loadPetSheet()]);
  assert.strictEqual(pet.image, other.image, "pet and menu must share the decoded image");
  assert.strictEqual(cold.configRequests(), 1, "shared sheet must read pet configuration once");
  assert.deepStrictEqual(cold.requested, ["assets/pet/shared-compressed.webp"], "first visit must only load the compressed sheet for display");

  const warm = imageLoader("blob:cached-original");
  const [game, duplicate] = await Promise.all([warm.loadHomeImage("games.webp"), warm.loadHomeImage("games.webp")]);
  assert.strictEqual(game, duplicate);
  assert.deepStrictEqual(warm.requested, ["blob:cached-original"], "warm cache must avoid the original network URL");
  assert.deepStrictEqual(warm.cacheReads, ["games.webp"], "concurrent consumers share one cache lookup");
  await warm.loadPetSheet();
  assert.deepStrictEqual(warm.requested, ["blob:cached-original", "blob:cached-original"], "cached pet sheet must skip compressed and original network requests");

  const uncachedMenu = imageLoader(null);
  await uncachedMenu.loadHomeImage("games.webp");
  assert.deepStrictEqual(uncachedMenu.requested, ["games.webp"], "uncached menu art must still load from the network");

  const persistedMenu = imageLoader(null, [], true);
  await Promise.all([persistedMenu.loadHomeImage("games.webp"), persistedMenu.loadHomeImage("games.webp")]);
  assert.deepStrictEqual(persistedMenu.downloads, ["games.webp"], "cold menu must download once to populate the cache");
  assert.deepStrictEqual(persistedMenu.requested, ["blob:downloaded"], "display must reuse the saved download instead of requesting the original again");

  const broken = imageLoader("blob:broken", ["blob:broken", "assets/pet/shared-compressed.webp"]);
  assert(await broken.loadPetSheet(), "an unusable cache and preview must recover using the original");
  assert.deepStrictEqual(broken.requested, ["blob:broken", "assets/pet/shared-compressed.webp", "assets/pet/shared.webp"]);

  const fileOptions = {
    window: { GhImg: { candidates: () => ["first", "second"] } },
    File, URL, location: { href: "https://example.test/" }
  };
  const attempts = [];
  const gif = fs.readFileSync("assets/placeholders/naidan_andi.gif");
  const original = setup(async url => {
    attempts.push(url);
    const content = url === "first" ? "<html>Unavailable</html>" : gif;
    return { ok: true, blob: async () => new Blob([content], { type: "image/gif" }) };
  }, fileOptions);
  const file = await original.originalFile("assets/a%3Fb.gif");
  assert.deepStrictEqual(attempts, ["first", "second"]);
  assert.strictEqual(file.name, "a_b.gif");
  assert.strictEqual(file.type, "image/gif");
  const shareContext = { window: { isSecureContext: false }, navigator: {} };
  const { shareProblem } = setup(null, shareContext);
  assert.match(shareProblem(file), /HTTPS/, "LAN HTTP should explain the unavailable API");
  shareContext.window.isSecureContext = true;
  assert.match(shareProblem(file), /浏览器/);
  shareContext.window.document = { featurePolicy: { features: () => ["web-share"], allowsFeature: () => false } };
  assert.match(shareProblem(file), /权限策略/);
  delete shareContext.window.document;
  shareContext.navigator.share = () => { throw new Error("checking capability must not send anything"); };
  assert.match(shareProblem(file), /无法检测/);
  shareContext.navigator.canShare = () => false;
  assert.match(shareProblem(undefined), /准备/);
  assert.match(shareProblem(null), /读取/);
  assert.match(shareProblem(file), /下载/);
  shareContext.navigator.canShare = () => { throw new Error("unsupported"); };
  assert.match(shareProblem(file), /下载/);
  shareContext.navigator.canShare = data => data.files.length === 1 && data.files[0] === file && !data.url;
  assert.equal(shareProblem(file), "", "only the original file should be offered for file sharing");
  let writing = false;
  const clipboard = setup(null, {
    ClipboardItem: class { constructor(data) { this.data = data; } },
    navigator: { clipboard: { write([item]) { writing = true; return item.data["image/png"]; } } }
  });
  const png = new Blob(["mock"], { type: "image/png" });
  const write = clipboard.copyImage(Promise.resolve(png));
  assert(writing, "the clipboard request must start during the click");
  assert.strictEqual(await write, png);
  await assert.rejects(clipboard.copyImage(file), "copy must not flatten a GIF");
  await assert.rejects(clipboard.copyImage(Promise.reject(new Error("offline"))), /offline/);
  assert.deepStrictEqual(Buffer.from(await file.arrayBuffer()), gif);
  assert.strictEqual(await original.fileExtension(new Blob([gif], { type: "image/png" })), "");
  assert.strictEqual(await original.fileExtension(new Blob([], { type: "image/gif" })), "");
  assert.strictEqual(original.timers.size, 0);

  let count = 0;
  const slow = setup((url, { signal }) => {
    count++;
    return new Promise((resolve, reject) => signal.addEventListener("abort", () => reject(new Error("aborted"))));
  }, fileOptions);
  const controller = new AbortController();
  const pending = slow.originalFile("a.gif", controller.signal);
  controller.abort();
  await assert.rejects(pending);
  assert.strictEqual(count, 1, "closing the dialog must not fetch the next candidate");
  assert.strictEqual(slow.timers.size, 0);
  await assert.rejects(slow.originalFile("a.gif"));
  assert.strictEqual(count, 3, "a timed-out candidate must advance to the alternate URL");
  assert.strictEqual(slow.timers.size, 0);
  console.log("resource loading recovery passed");
})().catch((error) => { console.error(error); process.exitCode = 1; });
