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
const { cues } = context.window.NaiPortal;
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
assert.equal(portrait.dataset.pose, "after-laugh");
tick(300);
assert.equal(portrait.dataset.pose, "peek");
tick(1500);
assert.equal(portrait.dataset.pose, undefined);
for (const interruptAtPeek of [false, true]) {
  finishLaugh();
  if (interruptAtPeek) tick(300);
  context.window.NaiPortal.reset();
  assert.equal(pending.size, 0);
  assert.equal(portrait.dataset.pose, undefined);
}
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
console.log("portal performance cues and reduced motion passed");
