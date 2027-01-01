const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");

const pending = new Map();
const context = {
  window: {},
  setTimeout(fn, ms) { pending.set(fn, ms); return fn; },
  clearTimeout(fn) { pending.delete(fn); }
};
const source = fs.readFileSync("assets/js/portal.js", "utf8").replace(
  "window.NaiPortal =",
  "portrait = { dataset: {} }; window.preview = { portrait, finishLaugh, pageTarget, perform }; window.NaiPortal ="
);
vm.runInNewContext(source, context);
const { cues, gazeFromPointer, randomGaze, createGazeController } = context.window.NaiPortal;
const gazeBox = { left: 0, top: 0, width: 100, height: 100 };
const near = gazeFromPointer(gazeBox, 40, 45);
assert.ok(Math.abs(near.x) < 1 && Math.abs(near.y) < 1);
const topLeft = gazeFromPointer(gazeBox, -1000, -1000);
assert.equal(topLeft.x, -10); assert.equal(topLeft.y, -7);
const center = gazeFromPointer(gazeBox, 50, 50);
assert.equal(center.x, 0); assert.equal(center.y, 0);
const bottomRight = gazeFromPointer(gazeBox, 1000, 1000);
assert.equal(bottomRight.x, 10); assert.equal(bottomRight.y, 7);
let seed = 123456789;
const random = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};
let previousGaze;
for (let i = 0; i < 100; i += 1) {
  const gaze = randomGaze(random, previousGaze);
  assert.ok(Math.abs(gaze.x) <= 10 && Math.abs(gaze.y) <= 7);
  assert.ok(Math.hypot(gaze.x / 10, gaze.y / 7) <= 1.0001);
  if (previousGaze) assert.ok(Math.hypot(gaze.x - previousGaze.x, gaze.y - previousGaze.y) > 0);
  previousGaze = gaze;
}

const tracked = createGazeController({ random });
tracked.setEnabled(true, 0);
tracked.pointerMove(gazeBox, 90, 50, 100, 10);
assert.equal(tracked.snapshot().state, "notice");
tracked.tick(200, 0.016);
assert.equal(tracked.snapshot().state, "track");
const fixationDeadline = tracked.snapshot().deadline;
assert.ok(fixationDeadline >= 2000 && fixationDeadline <= 4400, "continuous staring must have a firm upper bound");
tracked.tick(fixationDeadline + 1, 0.05);
assert.equal(tracked.snapshot().state, "avert", "a stationary pointer must eventually be looked away from");

const leftHalf = createGazeController({ random });
leftHalf.setEnabled(true, 0);
leftHalf.pointerMove(gazeBox, 90, 50, 100, 10);
leftHalf.tick(200, 0.016);
leftHalf.pointerMove(gazeBox, 10, 50, 100, 210);
assert.equal(leftHalf.snapshot().state, "rest");
assert.equal(leftHalf.snapshot().target.x, 0);
assert.equal(leftHalf.snapshot().target.y, 0);
leftHalf.pointerMove(gazeBox, 10, 50, 100, 220, true);
assert.equal(leftHalf.snapshot().state, "notice", "touches on the portrait also work on its left half");
assert.ok(leftHalf.snapshot().target.x < 0);

const departed = createGazeController({ random });
departed.setEnabled(true, 0);
departed.pointerMove(gazeBox, 90, 50, 100, 10);
departed.tick(200, 0.016);
departed.pointerLeave(210);
assert.equal(departed.snapshot().state, "wander", "leaving the window must immediately release attention");
assert.equal(departed.snapshot().pointerActive, false);

const interrupted = createGazeController({ random });
interrupted.setEnabled(true, 0);
interrupted.pointerMove(gazeBox, 90, 50, 100, 10);
interrupted.tick(200, 0.016);
interrupted.setPaused(true, 210);
assert.equal(interrupted.snapshot().state, "paused");
assert.equal(interrupted.snapshot().closure, 0);
interrupted.setPaused(false, 400);
assert.equal(interrupted.snapshot().state, "notice", "expression actions must hand gaze back smoothly");
interrupted.setEnabled(false, 500);
assert.equal(interrupted.snapshot().state, "sleep");
assert.equal(interrupted.snapshot().position.x, 0);
assert.equal(interrupted.snapshot().position.y, 0);
interrupted.tick(600, 0.016);
assert.equal(interrupted.snapshot().closure, 0);

const blinking = createGazeController({ random });
blinking.setEnabled(true, 0);
let maxClosure = 0;
for (let at = 16; at <= 10000; at += 16) {
  maxClosure = Math.max(maxClosure, blinking.tick(at, 0.016).closure);
}
assert.ok(maxClosure > 0.9, "idle gaze must include randomized blinks");
blinking.setEnabled(false, 10016);
assert.equal(blinking.snapshot().closure, 0);

const plan = (action, reduced = false) => Array.from(cues(action, reduced), pair => Array.from(pair));

const poses = {
  laugh: ["laugh", "settle"],
  greet: ["startled", "dazed"],
  slap: ["glance", "slap"],
  sway: [null, "sway"],
  puff: [null, "puff"]
};
for (const [pose, sequence] of Object.entries(poses)) {
  for (const [beatMs, endMs] of [[1, 2], [370, 3860], [800, 1200]]) {
    const action = { pose, beatMs, endMs };
    const frames = plan(action);
    assert.deepEqual(frames.map(pair => pair[1]), sequence);
    assert.equal(frames[0][0], 0);
    assert.equal(frames[1][0], beatMs);
    assert.ok(frames.at(-1)[0] < endMs);
    assert.ok(frames.slice(1).every(([ms], i) => ms > frames[i][0]));
    const still = { laugh: "laugh", greet: "startled", slap: "slap", sway: "sway", puff: "puff" };
    assert.deepEqual(plan(action, true), [[sequence[0] ? 0 : beatMs, still[pose]]]);
  }
}
const voices = JSON.parse(fs.readFileSync("data/naiwa/voice.json", "utf8"));
const laugh = voices.find(line => line.action?.pose === "laugh").action;
assert.deepEqual(plan(laugh)[0], [laugh.onsetMs, "laugh"]);
assert.ok(!plan(laugh).some(([, pose]) => pose === "peek"), "never peek on a playback timer");
assert.deepEqual(plan({ pose: "unknown" }), []);
const { finishLaugh, portrait } = context.window.preview;
const tick = minMs => {
  assert.equal(pending.size, 1);
  const [[fn, delay]] = pending;
  assert.ok(delay >= minMs);
  pending.delete(fn);
  fn();
};
finishLaugh();
assert.equal(portrait.dataset.pose, "peek", "the mouth and squint must change on the same frame");
assert.equal(pending.size, 1);
tick(900);
assert.equal(portrait.dataset.pose, undefined);
assert.equal(pending.size, 0);
finishLaugh();
assert.equal(portrait.dataset.pose, "peek");
context.window.NaiPortal.reset();
assert.equal(pending.size, 0);
assert.equal(portrait.dataset.pose, undefined);
// 用可停顿、跳帧的播放时钟检查字幕和实际动作共用时间轴。
const { perform, pageTarget } = context.window.preview;
const caption = { textContent: "" };
const animation = { pause() {}, currentTime: 0 };
let draw;
context.requestAnimationFrame = fn => { draw = fn; return 1; };
context.cancelAnimationFrame = () => { draw = null; };
context.document = { getElementById: () => caption };
portrait.style = { setProperty() {} };
portrait.getAnimations = () => [animation];
for (const voice of voices.filter(line => line.action)) {
  caption.textContent = "";
  const track = plan(voice.action).filter(pair => pair[1]);
  let now = 0;
  perform(voice, false, () => now);
  for (const [ms, pose] of track) {
    now = ms - 1;
    draw();
    assert.notEqual(portrait.dataset.pose, pose);
    now = ms;
    draw();
    assert.equal(portrait.dataset.pose, pose);
    assert.equal(caption.textContent, voice.text);
    now += 78;
    draw();
    draw();
    assert.equal(animation.currentTime, 78);
  }
  context.window.NaiPortal.reset();
  assert.equal(draw, null);
}
const pages = [800, 800, 800];
assert.equal(pageTarget(pages, 800, 2050, 0, 1), 800);
assert.equal(pageTarget(pages, 800, 2050, 1600, 1), 2050);
assert.equal(pageTarget(pages, 800, 2050, 2050, -1), 1600);
assert.equal(pageTarget([800, 1000, 800], 800, 2250, 850, 1), null);
assert.equal(pageTarget([800, 1000, 800], 800, 2250, 1800, -1), 1000);
const html = fs.readFileSync("index.html", "utf8");
assert.ok(!html.includes("intro-projectile"));
assert.ok(!html.includes("playIntro"));
assert.equal((html.match(/class="hero-tile /g) || []).length, 4);
assert.equal((html.match(/<button class="hero-tile t\d" type="button">/g) || []).length, 4);
assert.match(fs.readFileSync("assets/js/app.js", "utf8"), /tile\.addEventListener\("click", .*toast\(.*正在开发中/);
const frogTag = (html.match(/<button\b[^>]*\bid="talkToFrog"[^>]*>/) || [""])[0];
assert.ok(frogTag, "homepage Naiwa illustration must stay in the document");
assert.ok(!/\shidden(?:\s|=|>)/.test(frogTag), "homepage Naiwa illustration must not be hidden");
const petToggleTag = (html.match(/<button\b[^>]*\bid="petToggle"[^>]*>/) || [""])[0];
assert.match(petToggleTag, /aria-pressed="true"/, "pet default state must match the initial button state");
const libraryCss = fs.readFileSync("assets/css/library.css", "utf8");
assert.match(libraryCss, /\.cover-art\s*\{[^}]*-webkit-tap-highlight-color:\s*transparent/);
assert.match(
  libraryCss,
  /:root\.home-page \.hero-inner\s*\{[^}]*grid-template-columns:\s*1\.02fr 1fr/s,
  "desktop hero must keep its two-column composition"
);
const portalCss = fs.readFileSync("assets/css/portal.css", "utf8");
assert.match(portalCss, /#talkToFrog:focus-visible\s*\{\s*outline:\s*none;?\s*\}/,
  "the homepage Naiwa button must not show the default tab focus ring");
const petSource = fs.readFileSync("assets/js/pet.js", "utf8");
assert.doesNotMatch(libraryCss, /\.cover-wrap #naiPet[^{]*\{[^}]*transform:\s*none/,
  "the cover must not override pet movement");
assert.doesNotMatch(libraryCss, /\[data-view="library"\]\s+#naiPet[^{]*\{[^}]*transform:\s*none/);
// 驱动实际移动循环，检查顶部空隙和宽、窄首屏的边界和折返帧。
for (const width of [80, 375, 1366]) {
  let time = 0;
  const node = { offsetWidth: 54, dataset: {}, style: { setProperty() {} } };
  const sprite = { style: {}, classList: { toggle() {} } };
  const pet = {
    window: { innerWidth: width, requestAnimationFrame() {} },
    document: { dispatchEvent() {} }, CustomEvent: class {},
    Date: { now: () => time }, configData: JSON.parse(fs.readFileSync("data/pet.json", "utf8")),
    nodeStub: node, spriteStub: sprite
  };
  vm.runInNewContext(petSource.replace("window.NaiPet =", `
    config = configData; node = nodeStub; sprite = spriteStub;
    cover = { clientWidth: window.innerWidth }; x = clampX(24);
    setState("idle", 1400);
    window.step = now => { tick(now); return { x, y, id: anim.id }; };
    window.NaiPet =`), pet);
  let peak = 0;
  let turned = false;
  for (time = 0; time < 10000 && !turned; time += 25) {
    const frame = pet.window.step(time);
    assert.equal(frame.y, 0);
    assert.ok(frame.x >= 4 && frame.x <= width - 62);
    if (frame.x < peak) {
      assert.equal(frame.id, "walk-left");
      turned = true;
    }
    peak = Math.max(peak, frame.x);
  }
  assert.equal(peak, width - 62);
  assert.ok(turned);
}
assert.match(petSource, /localStorage\.removeItem\("nai-pet-off"\)/, "showing the pet must clear the persisted off state");
assert.match(petSource, /if \(stored === "1"\)/, "pet must remain visible by default");
console.log("portal performance cues and reduced motion passed");
