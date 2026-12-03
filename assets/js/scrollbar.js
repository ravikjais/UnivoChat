/**
 * UnivoChat — the scroll handle on the conversation list and the messages.
 *
 * A browser's own handle is as long as the list is short, and cannot be told
 * otherwise. This one is always the same pill. It only draws and drags:
 * the wheel, the keyboard and touch still scroll the pane itself, and where
 * there is no mouse the browser's own bar is left alone.
 */
const ScrollHandle = (() => {
  "use strict";

  const mouse = window.matchMedia("(hover: hover) and (pointer: fine)");
  const END = 10; // clear space above and below the line it runs on

  function attach(pane) {
    if (!pane || !pane.parentElement) return;

    const bar = document.createElement("div");
    bar.className = "bar";
    bar.setAttribute("aria-hidden", "true");
    const pill = document.createElement("i");
    bar.append(pill);
    pane.after(bar);

    let frame = 0;
    let held = null; // { y, behavior } while the pill is being dragged

    const room = () => pane.scrollHeight - pane.clientHeight;
    const run = () => bar.clientHeight - pill.offsetHeight;

    function draw() {
      frame = 0;
      const on = mouse.matches && pane.clientHeight > 0 && room() > 1;
      pane.classList.toggle("has-bar", mouse.matches);
      bar.hidden = !on;
      if (!on) return;

      // Part of a pane may lie behind something; it says how much.
      const look = getComputedStyle(pane);
      const hidden = (parseFloat(look.scrollPaddingTop) || 0) + (parseFloat(look.getPropertyValue("--bar-clear")) || 0);
      bar.style.top = pane.offsetTop + hidden + END + "px";
      bar.style.height = Math.max(0, pane.offsetHeight - hidden - 2 * END) + "px";
      bar.style.left = pane.offsetLeft + pane.offsetWidth - bar.offsetWidth + "px";
      const at = Math.min(1, Math.max(0, pane.scrollTop / room()));
      pill.style.transform = `translateY(${(at * run()).toFixed(1)}px)`;
    }
    function soon() {
      if (!frame) frame = requestAnimationFrame(draw);
    }

    function release() {
      if (!held) return;
      pane.style.scrollBehavior = held.behavior;
      held = null;
      bar.classList.remove("is-held");
    }

    bar.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      e.preventDefault(); // the text field keeps the keyboard
      const box = pill.getBoundingClientRect();
      if (e.clientY < box.top || e.clientY > box.bottom) {
        pane.scrollBy({ top: (e.clientY < box.top ? -0.9 : 0.9) * pane.clientHeight });
        return;
      }
      held = { y: e.clientY, behavior: pane.style.scrollBehavior };
      pane.style.scrollBehavior = "auto";
      bar.setPointerCapture(e.pointerId);
      bar.classList.add("is-held");
    });
    // Step by step, so older messages arriving above mid-drag cause no jump.
    bar.addEventListener("pointermove", (e) => {
      if (!held || run() < 1) return;
      pane.scrollTop += ((e.clientY - held.y) * room()) / run();
      held.y = e.clientY;
    });
    bar.addEventListener("pointerup", release);
    bar.addEventListener("lostpointercapture", release);
    // The wheel works over the bar as it does beside it.
    bar.addEventListener("wheel", (e) => pane.scrollBy({ top: e.deltaY, behavior: "auto" }), { passive: true });

    pane.addEventListener("scroll", soon, { passive: true });
    const size = new ResizeObserver(soon);
    size.observe(pane);
    const watch = () => [...pane.children].forEach((child) => size.observe(child));
    new MutationObserver(() => {
      watch();
      soon();
    }).observe(pane, { childList: true });
    watch();
    mouse.addEventListener("change", soon);
    draw();
  }

  attach(document.getElementById("contactsList"));
  attach(document.getElementById("messagesWrap"));

  return { attach };
})();
