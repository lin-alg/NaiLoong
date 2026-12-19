(() => {
  "use strict";

  // 只编排播放中的动作。笑完偷看由播放结束事件触发。
  function cues({ pose, beatMs, onsetMs = 0 }, reduced) {
    const parts = {
      laugh: ["laugh", "settle"],
      greet: ["startled", "dazed"],
      slap: ["glance", "slap"],
      sway: [null, "sway"],
      puff: [null, "puff"]
    }[pose];
    if (!Array.isArray(parts)) return [];
    if (reduced) {
      const still = pose === "laugh" || pose === "greet" ? parts[0] : parts[1];
      return [[parts[0] ? onsetMs : beatMs, still]];
    }
    return [[onsetMs, parts[0]], [beatMs, parts[1]]];
  }

  const LOOK_X = 10;
  const LOOK_Y = 7;
  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const between = (random, min, max) => min + random() * (max - min);
  const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  function gazeFromPointer(box, clientX, clientY) {
    const dx = clientX - (box.left + box.width / 2);
    const dy = clientY - (box.top + box.height / 2);
    const reachX = box.width / 2 + 220;
    const reachY = box.height / 2 + 160;
    return {
      x: clamp(dx / reachX * LOOK_X, -LOOK_X, LOOK_X),
      y: clamp(dy / reachY * LOOK_Y, -LOOK_Y, LOOK_Y)
    };
  }
  // 在椭圆内取点，并避开与上一次几乎相同的方向，减少机械感。
  function randomGaze(random = Math.random, previous) {
    let point = { x: 0, y: 0 };
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const angle = random() * Math.PI * 2;
      const radius = 0.3 + Math.sqrt(random()) * 0.7;
      point = {
        x: Math.cos(angle) * LOOK_X * radius,
        y: Math.sin(angle) * LOOK_Y * radius
      };
      if (!previous || distance(point, previous) > 2.4) return point;
    }
    return previous ? { x: -previous.x, y: -previous.y } : point;
  }

  // 注意力状态机只输出视线和眨眼，不直接操作 DOM，便于用固定时钟测试。
  function createGazeController({ random = Math.random } = {}) {
    let enabled = false;
    let paused = false;
    let state = "sleep";
    let deadline = 0;
    let pointer = null;
    let pendingTarget = null;
    let lastPointerAt = 0;
    let lastTargetAt = 0;
    let saccadeUntil = 0;
    let position = { x: 0, y: 0 };
    let target = { x: 0, y: 0 };
    let micro = { x: 0, y: 0 };
    let microUntil = 0;
    let nextMicroAt = 0;
    let closure = 0;
    let blinkPhase = "open";
    let blinkAt = 0;
    let blinkCloseMs = 0;
    let blinkHoldMs = 0;
    let blinkOpenMs = 0;
    let blinkRemaining = 0;
    let nextBlinkAt = 0;
    const active = () => enabled && !paused;

    function startBlink(at, count = 1) {
      if (!active() || blinkPhase !== "open") return;
      blinkRemaining = count;
      blinkPhase = "closing";
      blinkAt = at;
      blinkCloseMs = between(random, 70, 110);
      blinkHoldMs = between(random, 30, 60);
      blinkOpenMs = between(random, 90, 140);
    }

    function enter(next, at, desired) {
      state = next;
      pendingTarget = null;
      if (next === "rest") {
        target = { x: 0, y: 0 };
        deadline = at + between(random, 900, 1800);
      } else if (next === "notice") {
        target = desired || (pointer ? gazeFromPointer(pointer.box, pointer.x, pointer.y) : { x: 0, y: 0 });
        lastTargetAt = at;
        saccadeUntil = at + 120;
        deadline = at + between(random, 90, 160);
        if (distance(position, target) > 4 && random() < 0.18) startBlink(at);
      } else if (next === "track") {
        target = pointer ? gazeFromPointer(pointer.box, pointer.x, pointer.y) : { x: 0, y: 0 };
        lastTargetAt = at;
        deadline = at + between(random, 1800, 4200);
      } else if (next === "avert") {
        target = randomGaze(random, position);
        deadline = at + between(random, 450, 1100);
      } else if (next === "wander") {
        target = randomGaze(random, position);
        deadline = at + between(random, 900, 2400);
      }
    }

    function updateBlink(at) {
      if (!active()) {
        closure = 0;
        blinkPhase = "open";
        blinkRemaining = 0;
        return;
      }
      if (blinkPhase === "open") {
        if (at >= nextBlinkAt) startBlink(at, blinkRemaining || 1);
        return;
      }
      const elapsed = at - blinkAt;
      if (blinkPhase === "closing") {
        const progress = clamp(elapsed / blinkCloseMs, 0, 1);
        closure = progress * progress * (3 - 2 * progress);
        if (progress >= 1) {
          closure = 1;
          blinkPhase = "held";
          blinkAt = at;
        }
      } else if (blinkPhase === "held") {
        closure = 1;
        if (elapsed >= blinkHoldMs) {
          blinkPhase = "opening";
          blinkAt = at;
        }
      } else if (blinkPhase === "opening") {
        const progress = clamp(elapsed / blinkOpenMs, 0, 1);
        closure = 1 - progress * progress * (3 - 2 * progress);
        if (progress >= 1) {
          closure = 0;
          blinkPhase = "open";
          if (blinkRemaining > 1) {
            blinkRemaining -= 1;
            nextBlinkAt = at + between(random, 120, 220);
          } else {
            blinkRemaining = 0;
            nextBlinkAt = at + between(random, 3200, 7000);
          }
        }
      }
    }

    function updateMicro(at) {
      if (at >= microUntil) micro = { x: 0, y: 0 };
      if (state !== "track" || !pointer || blinkPhase !== "open" || at - lastPointerAt < 450 || at < nextMicroAt) return;
      micro = { x: between(random, -0.55, 0.55), y: between(random, -0.45, 0.45) };
      microUntil = at + 120;
      nextMicroAt = at + between(random, 700, 1600);
    }

    function setEnabled(value, at) {
      if (enabled === value) return;
      enabled = value;
      pointer = null;
      pendingTarget = null;
      micro = { x: 0, y: 0 };
      closure = 0;
      blinkPhase = "open";
      blinkRemaining = 0;
      if (!enabled) {
        state = "sleep";
        position = { x: 0, y: 0 };
        target = { x: 0, y: 0 };
        return;
      }
      if (paused) {
        state = "paused";
        return;
      }
      enter("rest", at);
      nextBlinkAt = at + between(random, 1200, 3000);
    }

    function setPaused(value, at) {
      if (paused === value) return;
      paused = value;
      closure = 0;
      blinkPhase = "open";
      blinkRemaining = 0;
      pendingTarget = null;
      if (paused) {
        state = "paused";
        target = { ...position };
        return;
      }
      if (!enabled) return;
      enter(pointer ? "notice" : "rest", at);
      nextBlinkAt = at + between(random, 600, 1800);
    }

    function pointerMove(box, clientX, clientY, viewportWidth, at, onPortrait = false) {
      if (!onPortrait && clientX < viewportWidth / 2) {
        pointer = null;
        pendingTarget = null;
        if (active() && state !== "rest") enter("rest", at);
        return;
      }
      pointer = { box, x: clientX, y: clientY };
      lastPointerAt = at;
      micro = { x: 0, y: 0 };
      if (!active()) return;
      const desired = gazeFromPointer(box, clientX, clientY);
      if (state !== "notice" && state !== "track") {
        enter("notice", at, desired);
        return;
      }
      if (state === "notice") {
        target = desired;
        lastTargetAt = at;
        return;
      }
      const delta = distance(target, desired);
      if (delta < 1.2) return;
      if (at - lastTargetAt >= 90 || delta > 4) {
        target = desired;
        lastTargetAt = at;
        if (delta > 5) saccadeUntil = at + 120;
      } else {
        pendingTarget = desired;
      }
    }

    function pointerLeave(at) {
      const hadPointer = Boolean(pointer);
      pointer = null;
      pendingTarget = null;
      if (hadPointer && active() && (state === "notice" || state === "track" || state === "rest")) enter("wander", at);
    }

    function tick(at, dt) {
      const oldX = position.x;
      const oldY = position.y;
      const oldClosure = closure;
      if (active()) {
        if (pendingTarget && at - lastTargetAt >= 90) {
          target = pendingTarget;
          pendingTarget = null;
          lastTargetAt = at;
        }
        if (at >= deadline) {
          if (state === "notice") enter("track", at);
          else if (state === "track") enter("avert", at);
          else if (state === "avert") enter(pointer && random() < 0.7 ? "notice" : "wander", at);
          else if (state === "rest" || state === "wander") enter(pointer ? "notice" : "wander", at);
        }
        updateMicro(at);
        updateBlink(at);
        const renderTarget = { x: target.x + micro.x, y: target.y + micro.y };
        const tau = at < saccadeUntil ? 0.05 : state === "track" ? 0.14 : state === "avert" ? 0.12 : 0.18;
        const alpha = 1 - Math.exp(-Math.max(0, dt) / tau);
        position.x += (renderTarget.x - position.x) * alpha;
        position.y += (renderTarget.y - position.y) * alpha;
        if (Math.abs(renderTarget.x - position.x) < 0.005) position.x = renderTarget.x;
        if (Math.abs(renderTarget.y - position.y) < 0.005) position.y = renderTarget.y;
      }
      return {
        x: position.x,
        y: position.y,
        closure,
        state,
        changed: Math.abs(position.x - oldX) > 0.005 || Math.abs(position.y - oldY) > 0.005 || Math.abs(closure - oldClosure) > 0.005
      };
    }

    return {
      setEnabled, setPaused, pointerMove, pointerLeave, tick,
      snapshot: () => ({
        state, position: { ...position }, target: { ...target }, closure,
        pointerActive: Boolean(pointer), deadline
      })
    };
  }

  let portrait;
  let frame = 0;
  let pauseGaze = () => {};
  let resumeGaze = () => {};
  const timers = new Set();
  function reset() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    timers.forEach(clearTimeout);
    timers.clear();
    if (portrait) delete portrait.dataset.pose;
    resumeGaze();
  }

  // 笑声落下时同时闭嘴、眯眼，留一小拍让人看清鬼脸。
  const peekMs = 1000;
  function finishLaugh() {
    reset();
    pauseGaze();
    portrait.dataset.pose = "peek";
    timers.add(setTimeout(reset, peekMs));
  }

  function perform(voice, reduced, clock) {
    reset();
    const action = voice.action;
    const track = action ? cues(action, reduced).filter(([, pose]) => pose) : [];
    const caption = document.getElementById("coverVoice");
    if (!track.length) {
      caption.textContent = voice.text;
      return;
    }
    pauseGaze();
    portrait.style.setProperty("--phrase-duration", (action.endMs - action.beatMs) + "ms");
    let active = -1;
    let animations = [];
    // 画面每帧读取已播放的时间。缓冲时停在当前帧，掉帧后直接追上音频。
    function draw() {
      const ms = clock();
      let next = active;
      while (next + 1 < track.length && ms >= track[next + 1][0]) next++;
      if (next !== active) {
        active = next;
        caption.textContent = voice.text;
        portrait.dataset.pose = track[active][1];
        if (reduced) return;
        animations = portrait.getAnimations({ subtree: true });
        for (const animation of animations) animation.pause();
      }
      for (const animation of animations) animation.currentTime = ms - track[active][0];
      frame = requestAnimationFrame(draw);
    }
    draw();
  }

  function setupStage({ paintMenuSpriteFrame, petData }, motion) {
    const stage = document.querySelector(".hero-visual");
    const tiles = [...stage.querySelectorAll(".hero-tile")];
    const playing = new Map();
    let visible = false;
    let idle;
    let previous = -1;

    function stop(tile) {
      const scene = playing.get(tile);
      if (!scene) return;
      clearTimeout(scene.timer);
      scene.jump?.cancel();
      scene.draw(0);
      playing.delete(tile);
    }

    function play(tile, delay = 0) {
      if (!visible || motion.matches || document.hidden) return;
      stop(tile);
      const art = tile.querySelector(".hero-art");
      const sheet = petData();
      const options = sheet?.animations.filter(a => ["wait", "run", "review"].includes(a.id));
      const row = options?.[Math.floor(Math.random() * options.length)];
      const scene = { draw() {} };
      let durations = [640];
      if (art.matches(".hero-art-games, .hero-art-tools")) {
        durations = Array(8).fill(120);
        scene.draw = frame => paintMenuSpriteFrame(art, frame);
      } else if (art.matches(".hero-art-other") && row) {
        durations = row.durations;
        scene.draw = frame => {
          art.style.backgroundPosition = frame / (sheet.columns - 1) * 100 + "% " +
            row.row / (sheet.rows - 1) * 100 + "%";
        };
      }
      playing.set(tile, scene);
      function step(frame) {
        if (frame >= durations.length) return stop(tile);
        if (!frame) {
          const lift = art.matches(".hero-art-winners") ? 26 : 8;
          scene.jump = art.animate([
            { transform: "none" }, { transform: "translateY(-" + lift + "px) rotate(-6deg)" },
            { transform: "rotate(3deg)" }, { transform: "none" }
          ], { duration: 620, easing: "ease-in-out" });
        }
        scene.draw(frame);
        scene.timer = setTimeout(() => step(frame + 1), durations[frame]);
      }
      scene.timer = setTimeout(() => step(0), delay);
    }

    function sync() {
      clearInterval(idle);
      tiles.forEach(stop);
      if (!visible || motion.matches || document.hidden) return;
      tiles.forEach((tile, i) => play(tile, i * 275));
      idle = setInterval(() => {
        if (playing.size) return;
        const bounds = stage.getBoundingClientRect();
        if (document.getElementById("contribute").getBoundingClientRect().top <= bounds.top) return;
        previous = (previous + 1 + Math.floor(Math.random() * (tiles.length - 1))) % tiles.length;
        play(tiles[previous]);
      }, 6200);
    }
    for (const tile of tiles) {
      tile.addEventListener("pointerenter", () => play(tile));
    }
    new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      sync();
    }).observe(stage);
    document.addEventListener("visibilitychange", sync);
    motion.addEventListener("change", sync);
  }

  // 一次有意的纵向滚动只跨一页。对超高页面，先让用户读完当前页。
  function pageTarget(heights, viewport, limit, y, direction) {
    let top = 0;
    const stops = [0];
    for (const h of heights) {
      const bottom = top + h - viewport;
      if (bottom > top + 2) {
        if (direction > 0 && y >= top - 1 && y < bottom - 1) return null;
        if (direction < 0 && y > top + 1 && y <= bottom + 1) return null;
        stops.push(bottom);
      }
      top += h;
      stops.push(top);
    }
    stops.push(limit);
    return (direction > 0 ? stops : stops.reverse())
      .find(stop => stop <= limit && (stop - y) * direction > 1) ?? null;
  }

  function setupPaging(pages, motion) {
    const desktop = matchMedia("(min-width: 761px)");
    const header = document.querySelector(".site-header");
    let total = 0;
    let last = -Infinity;
    let lockedUntil = 0;
    let turning = 0;
    function clear() {
      total = turning = lockedUntil = 0;
      last = -Infinity;
    }
    window.addEventListener("resize", clear);
    window.addEventListener("hashchange", clear);
    window.addEventListener("wheel", event => {
      if (document.documentElement.dataset.view !== "portal" || !desktop.matches || motion.matches ||
          !event.cancelable || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey ||
          event.shiftKey || Math.abs(event.deltaY) <= Math.abs(event.deltaX) ||
          document.querySelector("dialog[open], :focus-visible") ||
          event.target.closest("input, textarea, select, [contenteditable], .mobile-nav")) return;
      const now = performance.now();
      const direction = Math.sign(event.deltaY);
      const gap = now - last;
      last = now;
      // 惯性尾迹不应把第二次翻页也触发。反向滚动可立即打断。
      if (turning === direction && (now < lockedUntil || (gap < 105 && now < lockedUntil + 350))) {
        event.preventDefault();
        return;
      }
      turning = 0;
      const viewport = innerHeight - header.offsetHeight;
      const dest = pageTarget(pages.map(page => page.offsetHeight), viewport,
        document.documentElement.scrollHeight - innerHeight, scrollY, direction);
      if (dest === null) { total = 0; return; }
      event.preventDefault();
      if (gap > 420 || Math.sign(total) !== direction) total = 0;
      const unit = event.deltaMode === 1 ? 32 : event.deltaMode === 2 ? viewport : 1;
      total += event.deltaY * unit;
      if (Math.abs(total) < 150) return;
      total = 0;
      turning = direction;
      lockedUntil = now + 520;
      window.scrollTo({ top: dest, behavior: "smooth" });
    }, { passive: false });
  }

  function mount(api) {
    portrait = api.portrait;
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    // 如果内容超过一屏，先让页尾进入视口，再让下一页覆盖。
    const sizes = new ResizeObserver(entries => {
      for (const { target } of entries) {
        target.style.setProperty("--sheet-height", target.getBoundingClientRect().height + "px");
      }
    });
    const pages = [portrait.closest(".cover-wrap"), document.querySelector(".portal-sheet"),
      document.getElementById("contribute")];
    pages.forEach(page => sizes.observe(page));
    setupPaging(pages, motion);
    const gaze = createGazeController({ random: Math.random });
    const lid = portrait.querySelector(".naiwa-lid");
    let gazeFrame = 0;
    let lastGazeAt = 0;
    let gazePaused = false;
    let portraitVisible = true;
    let portraitBox = portrait.getBoundingClientRect();
    let portraitBoxDirty = false;
    let lastGazeRender = "";
    const canGaze = () => !motion.matches && !document.hidden && portraitVisible &&
      document.documentElement.dataset.view === "portal";
    const renderGaze = frame => {
      const key = [frame.x.toFixed(2), frame.y.toFixed(2), frame.closure.toFixed(3)].join(",");
      if (key === lastGazeRender) return;
      lastGazeRender = key;
      portrait.style.setProperty("--look-x", frame.x.toFixed(2) + "px");
      portrait.style.setProperty("--look-y", frame.y.toFixed(2) + "px");
      if (lid) {
        lid.setAttribute("y", (243 + frame.closure * 133).toFixed(2));
        lid.setAttribute("height", (314 - frame.closure * 266).toFixed(2));
      }
    };
    const gazeLoop = at => {
      gazeFrame = 0;
      if (!canGaze() || gazePaused) return;
      const dt = lastGazeAt ? Math.min((at - lastGazeAt) / 1000, 0.1) : 1 / 60;
      lastGazeAt = at;
      renderGaze(gaze.tick(at, dt));
      gazeFrame = requestAnimationFrame(gazeLoop);
    };
    const syncGazeLoop = () => {
      const now = performance.now();
      gaze.setEnabled(canGaze(), now);
      renderGaze(gaze.tick(now, 0));
      if (canGaze() && !gazePaused) {
        if (!gazeFrame) {
          lastGazeAt = 0;
          gazeFrame = requestAnimationFrame(gazeLoop);
        }
      } else if (gazeFrame) {
        cancelAnimationFrame(gazeFrame);
        gazeFrame = 0;
      }
    };
    const setGazePaused = value => {
      if (gazePaused === value) return;
      gazePaused = value;
      gaze.setPaused(value, performance.now());
      syncGazeLoop();
    };
    pauseGaze = () => setGazePaused(true);
    resumeGaze = () => setGazePaused(false);
    const syncGaze = () => {
      portraitBoxDirty = true;
      syncGazeLoop();
    };
    function follow(event) {
      const onPortrait = portrait.contains(event.target);
      if (event.pointerType === "touch" && (!onPortrait || !event.isPrimary)) return;
      if (portraitBoxDirty) {
        portraitBox = portrait.getBoundingClientRect();
        portraitBoxDirty = false;
      }
      gaze.pointerMove(portraitBox, event.clientX, event.clientY, window.innerWidth, performance.now(), onPortrait);
    }
    window.addEventListener("pointermove", follow);
    portrait.addEventListener("pointerdown", follow);
    const releasePointer = () => gaze.pointerLeave(performance.now());
    portrait.addEventListener("pointercancel", releasePointer);
    portrait.addEventListener("pointerup", event => {
      if (event.pointerType === "touch") releasePointer();
    });
    document.documentElement.addEventListener("pointerleave", releasePointer);
    document.addEventListener("pointerout", event => {
      if (!event.relatedTarget) releasePointer();
    });
    window.addEventListener("blur", releasePointer);
    window.addEventListener("hashchange", syncGaze);
    window.addEventListener("resize", syncGaze, { passive: true });
    window.addEventListener("scroll", () => { portraitBoxDirty = true; }, { passive: true });
    new IntersectionObserver(([entry]) => {
      portraitVisible = entry.isIntersecting;
      syncGazeLoop();
    }).observe(portrait);
    syncGazeLoop();
    let line = 0;
    portrait.addEventListener("click", async () => {
      const voices = api.voices();
      const voice = voices?.length && voices[line++ % voices.length];
      if (!voice) {
        const caption = document.getElementById("coverVoice");
        if (!voices) caption.setAttribute("aria-busy", "true");
        caption.textContent = voices ? "今天失声了…" : "等我清清嗓子…";
        return;
      }
      const action = voice.action;
      let started = false;
      const onEnd = () => {
        if (started && action?.pose === "laugh" && !motion.matches) finishLaugh();
      };
      const result = await api.playVoiceSrc(voice.src, onEnd, (action?.endMs || 0) / 1000, clock => {
        started = true;
        perform(voice, motion.matches, clock);
      });
      if (result === false) {
        // 设备拒绝播放或音频加载失败时，仍按同一份时间表演完动作。
        const start = performance.now();
        perform(voice, motion.matches, () => performance.now() - start);
        timers.add(setTimeout(() => {
          if (action?.pose === "laugh" && !motion.matches) finishLaugh();
          else reset();
        }, action?.endMs || 2000));
      }
    });
    motion.addEventListener("change", () => {
      reset();
      syncGaze();
    });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden && document.documentElement.dataset.view === "portal") api.stopVoice();
      syncGaze();
    });
    setupStage(api, motion);
  }

  window.NaiPortal = { mount, reset, cues, gazeFromPointer, randomGaze, createGazeController };
})();
