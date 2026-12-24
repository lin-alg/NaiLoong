const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const source = fs.readFileSync("assets/js/contribute.js", "utf8");
const home = "https://example.org/contribute.html";
const saved = new Map();

function openLesson(href, storage = saved) {
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) elements.set(id, {
      style: {}, clientWidth: 400, setAttribute() {}, focus() {}, scrollIntoView() {},
      addEventListener(name, fn) { this[name] = fn; }
    });
    return elements.get(id);
  };
  const entries = [href];
  const location = { href };
  const window = {
    location, NaiTheme: { init() {} }, matchMedia: () => ({ matches: true }),
    addEventListener(name, fn) { this[name] = fn; },
    localStorage: storage && {
      getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value),
      removeItem: key => storage.delete(key)
    },
    history: {
      pushState(_, title, url) { entries.push(location.href = url); },
      replaceState(_, title, url) { entries[entries.length - 1] = location.href = url; }
    }
  };
  const document = {
    getElementById: element, querySelector: element, querySelectorAll: () => [],
    addEventListener(name, fn) { this[name] = fn; }
  };
  vm.runInNewContext(source, { document, window, URL, URLSearchParams });
  document.DOMContentLoaded();
  return {
    element, location, entries,
    go(index) { location.href = entries[index]; window.popstate(); },
    position() { return [element("stepCounter").textContent, element("demoCounter").textContent]; }
  };
}

const lesson = openLesson(home);
lesson.element("nextStep").click();
lesson.element("nextStep").click();
lesson.element("demoNext").click();
const shared = lesson.location.href;
assert.equal(shared, home + "?step=3&operation=2#lesson");
const expected = ["STEP 3 OF 8", "操作 2 / 3"];
assert.deepEqual(openLesson(shared).position(), expected);
assert.deepEqual(openLesson(shared, null).position(), expected);
const resume = openLesson(home);
assert.match(resume.element("startLesson").textContent, /继续上次/);
resume.element("startLesson").click({ preventDefault() {} });
assert.deepEqual(resume.position(), expected);
lesson.go(2);
assert.equal(lesson.position()[1], "操作 1 / 3");
lesson.go(3);
assert.deepEqual(lesson.position(), expected);
lesson.go(0);
assert.equal(lesson.position()[0], "STEP 1 OF 8");
assert.equal(lesson.entries.length, 4);
const stale = openLesson(home + "?step=90&operation=99");
assert.deepEqual(stale.position(), ["STEP 8 OF 8", "操作 4 / 4"]);
assert.equal(stale.location.href, home + "?step=8&operation=4#lesson");
stale.element("restartLesson").click();
assert.equal(saved.size, 0);
assert.deepEqual(openLesson(home).position(), ["STEP 1 OF 8", "操作 1 / 2"]);

const narrow = openLesson(home);
narrow.element("stepSelect").change({ target: { value: "2" } });
assert.equal(narrow.position()[0], "STEP 3 OF 8");
assert.equal(narrow.element("stepSelect").value, "2");
assert.match(narrow.element("commandText").innerHTML, /<span>git fetch upstream preview<\/span>/);
narrow.go(0);
assert.equal(narrow.element("stepSelect").value, "0");
