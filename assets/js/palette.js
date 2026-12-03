/**
 * UnivoChat — choosing a colour palette.
 *
 * Works on its own (the profile page loads nothing else). A palette is worn the
 * moment it is picked and saved behind it; if it cannot be saved, the one before
 * goes back on and the page says why.
 */
(() => {
  "use strict";

  const root = document.documentElement;
  const pickers = [...document.querySelectorAll("[data-palettes]")];
  let saved = root.dataset.palette;
  let turn = 0;
  let queue = Promise.resolve();

  function wear(id) {
    root.dataset.palette = id;
    const input = document.querySelector(`[data-palettes] input[value="${id}"]`);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta && input) meta.content = input.dataset.page;
    document.querySelectorAll("[data-palettes] input").forEach((i) => {
      i.checked = i.value === id;
    });
  }

  function say(picker, text, bad = false) {
    const note = picker.parentElement.querySelector("[data-palette-note]");
    if (!note) return;
    note.textContent = text;
    note.classList.toggle("is-bad", bad);
  }

  function save(picker, id) {
    const mine = ++turn;
    wear(id);
    say(picker, "Saving…");
    queue = queue.then(() => mine === turn && send(picker, id, mine));
  }

  async function send(picker, id, mine) {
    try {
      const body = new FormData();
      body.append("palette", id);
      body.append("csrf_token", picker.dataset.token);
      const res = await fetch(picker.dataset.url, { method: "POST", body, credentials: "same-origin" });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) throw new Error(data.error || "The color could not be saved. Please try again.");
      saved = id;
      if (mine === turn) say(picker, "Saved. It follows you on every device.");
    } catch (err) {
      if (mine !== turn) return;
      wear(saved);
      say(picker, err instanceof TypeError ? "You are offline, so the color was not saved." : err.message, true);
    }
  }

  pickers.forEach((picker) => {
    picker.addEventListener("change", (e) => {
      if (e.target.name === "palette") save(picker, e.target.value);
    });
  });

  // The dashboard's window. openModal() and closeModal() are app.js's.
  const btn = document.getElementById("paletteBtn");
  const modal = document.getElementById("paletteModal");
  if (btn && modal && typeof openModal === "function") {
    btn.addEventListener("click", () => {
      pickers.forEach((p) => say(p, ""));
      openModal(modal);
      modal.querySelector("input:checked")?.focus({ preventScroll: true });
    });
  }
})();
