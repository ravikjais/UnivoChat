/**
 * UnivoChat — smooth scrolling (Lenis) for overview pages.
 *
 * Only the dashboard and the profile/admin pages use it. The chat, the
 * conversation list, tables, panels and fields keep native scrolling, where
 * the exact position matters.
 *
 * Off for reduced motion and for touch, both checked live: changing the system
 * setting takes effect without a reload. One animation loop drives every
 * instance, and stops when there are none.
 */
const Smooth = (() => {
  "use strict";

  const still = window.matchMedia("(prefers-reduced-motion: reduce)");
  const touch = window.matchMedia("(pointer: coarse)");
  const wanted = new Set(); // what asked for smoothing: an element, or window
  const live = new Map(); // and what is getting it: target -> Lenis
  let frame = 0;

  const allowed = () => typeof Lenis === "function" && !still.matches && !touch.matches;

  function tick(time) {
    live.forEach((lenis) => lenis.raf(time));
    frame = live.size ? requestAnimationFrame(tick) : 0;
  }

  function start(target) {
    if (live.has(target)) return;
    const page = target === window;
    live.set(
      target,
      new Lenis({
        wrapper: target,
        content: page ? document.documentElement : target.firstElementChild,
        lerp: 0.14,
        smoothWheel: true,
        syncTouch: false,
        autoRaf: false,
        // Anything that scrolls inside the page scrolls itself first.
        prevent: (node) => scrollsItself(node, page ? document.documentElement : target),
      }),
    );
    if (!frame) frame = requestAnimationFrame(tick);
  }

  function stop(target) {
    const lenis = live.get(target);
    if (!lenis) return;
    live.delete(target);
    lenis.destroy();
    if (!live.size && frame) {
      cancelAnimationFrame(frame);
      frame = 0;
    }
  }

  function scrollsItself(node, root) {
    if (!(node instanceof Element) || node === root || node === document.body) return false;
    if (node.scrollHeight <= node.clientHeight + 1) return false;
    return /(auto|scroll)/.test(getComputedStyle(node).overflowY);
  }

  function sync() {
    wanted.forEach((target) => (allowed() ? start(target) : stop(target)));
  }

  function mount(target = window) {
    wanted.add(target);
    sync();
  }

  function unmount(target = window) {
    wanted.delete(target);
    stop(target);
  }

  // The browser brings a focused field into view at once. A glide still under
  // way from the wheel would carry the page back off it, so it ends here.
  document.addEventListener("focusin", () => {
    live.forEach((lenis) => {
      lenis.stop();
      lenis.start();
    });
  });

  still.addEventListener("change", sync);
  touch.addEventListener("change", sync);
  // Leaving the page, or parking it in the back/forward cache, takes every
  // listener with it; coming back from that cache puts them in place again.
  window.addEventListener("pagehide", () => [...live.keys()].forEach(stop));
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) sync();
  });

  // The profile and admin pages scroll as a whole.
  if (document.body.classList.contains("admin-body")) mount(window);

  return { mount, unmount, get count() { return live.size; } };
})();
