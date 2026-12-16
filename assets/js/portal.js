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
  function randomGaze(random = Math.random) {
    return {
      x: (random() * 2 - 1) * LOOK_X,
      y: (random() * 2 - 1) * LOOK_Y
    };
  }

  let portrait;
  let frame = 0;
  const timers = new Set();
  function reset() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    timers.forEach(clearTimeout);
    timers.clear();
    if (portrait) delete portrait.dataset.pose;
  }

  // 笑声落下后先缓一口气，再留出一整拍让人看清鬼脸。
  const breathMs = 360;
  const peekMs = 1850;
  function finishLaugh() {
    reset();
    portrait.dataset.pose = "after-laugh";
    timers.add(setTimeout(() => {
      portrait.dataset.pose = "peek";
      timers.add(setTimeout(reset, peekMs));
    }, breathMs));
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
      tile.addEventListener("focus", () => play(tile));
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
    let gazeTimer = 0;
    let pointerInside = false;
    const setGaze = ({ x, y }) => {
      portrait.style.setProperty("--look-x", x + "px");
      portrait.style.setProperty("--look-y", y + "px");
    };
    const clearGaze = () => {
      portrait.style.removeProperty("--look-x");
      portrait.style.removeProperty("--look-y");
    };
    const canGaze = () => !motion.matches && !document.hidden && document.documentElement.dataset.view === "portal";
    const stopRandomGaze = () => {
      if (gazeTimer) clearTimeout(gazeTimer);
      gazeTimer = 0;
    };
    const scheduleRandomGaze = () => {
      stopRandomGaze();
      if (!canGaze() || pointerInside) return;
      gazeTimer = setTimeout(() => {
        gazeTimer = 0;
        if (!canGaze() || pointerInside) return;
        setGaze(randomGaze());
        scheduleRandomGaze();
      }, 2600 + Math.random() * 3000);
    };
    const syncGaze = () => {
      if (!canGaze()) {
        stopRandomGaze();
        clearGaze();
      } else if (!pointerInside) {
        scheduleRandomGaze();
      }
    };
    window.addEventListener("pointermove", event => {
      pointerInside = true;
      stopRandomGaze();
      if (!canGaze()) return;
      if (event.clientX < window.innerWidth / 2) {
        clearGaze();
        return;
      }
      setGaze(gazeFromPointer(portrait.getBoundingClientRect(), event.clientX, event.clientY));
    });
    const releasePointer = () => {
      pointerInside = false;
      scheduleRandomGaze();
    };
    document.documentElement.addEventListener("pointerleave", releasePointer);
    window.addEventListener("blur", releasePointer);
    window.addEventListener("hashchange", syncGaze);
    scheduleRandomGaze();
    let line = 0;
    portrait.addEventListener("click", async () => {
      const voices = api.voices();
      const voice = voices.length && voices[line++ % voices.length];
      if (!voice) return;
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
        perform(voice, true, () => Infinity);
        timers.add(setTimeout(reset, action?.endMs || 2000));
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

  window.NaiPortal = { mount, reset, cues, gazeFromPointer, randomGaze };
})();
