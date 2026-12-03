/**
 * UnivoChat — the dashboard.
 *
 * Loaded after app.js and leans on its globals (State, UNI, el, paintRows,
 * openRow, openChat, openGroup, openAvatar, handleSearch, chatOpen, isMobile,
 * showSidebarView, escHtml, escAttr).
 *
 * It asks the server for nothing. The unread strip comes from the poll that
 * fills the sidebar, the search is the sidebar's own, and the tools press the
 * rail's buttons — so nothing here can offer what the rail would not.
 */
const Home = (() => {
  "use strict";

  const $id = (id) => document.getElementById(id);
  const screen = $id("welcomeScreen");
  const strip = $id("unreadStrip");
  const box = $id("homeSearch");
  const input = $id("homeSearchInput");
  const clear = $id("homeSearchClear");
  const results = $id("homeResults");
  const hello = $id("homeHello");
  const date = $id("homeDate");
  if (!screen || !input) return { sync() {}, results() {} };

  // ── The unread strip, on a phone ──────────────────────────────
  const key = (c) => (c.is_group ? `data-gid="${c.id}"` : `data-uid="${c.id}"`);

  /** Every conversation, as the unsearched poll last had it. */
  function sync(users, groups) {
    const all = [
      ...users.map((u) => ({ ...u, is_group: false })),
      ...groups.map((g) => ({ ...g, is_group: true })),
    ].sort((a, b) => (b.last_ts || 0) - (a.last_ts || 0));
    const unread = all.filter((c) => c.unread);
    strip.hidden = !unread.length || !!el.searchInput.value.trim();
    paintRows(
      strip,
      unread.length
        ? `<h2>Unread <span class="home-count">${unread.length}</span></h2><ul>` +
            unread.slice(0, 12).map((c) => `
              <li><button type="button" class="strip-item" ${key(c)}>
                <span class="avatar-wrap"><img src="${escAttr(c.avatar || groupAvatarUri(c.name))}" alt="" class="avatar avatar-sm">
                  <span class="unread-badge">${c.unread > 99 ? "99+" : c.unread}<span class="sr-only"> unread</span></span></span>
                <span class="strip-name">${escHtml(c.is_group ? c.name : c.full_name)}</span>
              </button></li>`).join("") + "</ul>"
        : "",
    );
  }

  // ── Opening ───────────────────────────────────────────────────
  function press(e) {
    const face = e.target.closest(".avatar-view");
    if (face) return openAvatar(face.dataset.avatar, face.dataset.avatarName);
    const item = e.target.closest(".contact-item, .strip-item");
    if (!item) return;
    if (results.contains(item)) reset();
    openRow(item);
  }

  function pressKey(e) {
    if (e.key !== "Enter" && e.key !== " ") return;
    if (!e.target.classList.contains("contact-item")) return;
    e.preventDefault();
    press(e);
  }

  results.addEventListener("click", press);
  results.addEventListener("keydown", pressKey);
  strip.addEventListener("click", press);

  document.querySelectorAll("[data-press]").forEach((b) => {
    b.addEventListener("click", () => $id(b.dataset.press)?.click());
  });

  // The mark is the way back here from a conversation, without a reload.
  $id("railLogo")?.addEventListener("click", (e) => {
    if (!chatOpen() || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    showSidebarView();
    input.focus({ preventScroll: true });
  });

  // ── Search ────────────────────────────────────────────────────
  // The same question as the sidebar's box, asked through it, so the two can
  // never give different answers.
  function ask(q) {
    clear.hidden = !q;
    el.searchInput.value = q;
    handleSearch(q);
    if (!q.trim()) hide();
  }

  function hide() {
    results.hidden = true;
    paintRows(results, "");
  }

  function reset() {
    input.value = "";
    ask("");
  }

  /** renderContacts() hands over what it just drew for a search, or "". */
  function show(html) {
    strip.hidden = strip.hidden || !!html;
    const mine = input.value.trim() && input.value.trim() === el.searchInput.value.trim();
    if (!html || !mine) return hide();
    paintRows(results, html);
    results.hidden = !box.contains(document.activeElement);
  }

  input.addEventListener("input", () => ask(input.value));
  input.addEventListener("focus", () => {
    if (input.value.trim() && results.firstElementChild) results.hidden = false;
  });
  clear.addEventListener("click", () => {
    reset();
    input.focus();
  });
  // Typed into the sidebar instead: this box is no longer what is being asked.
  el.searchInput.addEventListener("input", () => {
    if (!input.value) return;
    input.value = "";
    clear.hidden = true;
    hide();
  });

  box.addEventListener("keydown", (e) => {
    const rows = results.hidden ? [] : [...results.querySelectorAll(".contact-item")];
    const at = rows.indexOf(document.activeElement);

    if (e.key === "Escape" && (input.value || !results.hidden)) {
      e.stopPropagation();
      if (at >= 0) return input.focus();
      reset();
    } else if (e.key === "Enter" && e.target === input && rows.length) {
      e.preventDefault();
      rows[0].click();
    } else if (e.key === "ArrowDown" && rows.length) {
      e.preventDefault();
      rows[Math.min(at + 1, rows.length - 1)].focus();
    } else if (e.key === "ArrowUp" && at >= 0) {
      e.preventDefault();
      (rows[at - 1] || input).focus();
    }
  });
  // Clicking or tabbing away puts the list down; the words stay in the box.
  document.addEventListener("pointerdown", (e) => {
    if (!box.contains(e.target)) results.hidden = true;
  });
  box.addEventListener("focusout", (e) => {
    if (e.relatedTarget && !box.contains(e.relatedTarget)) results.hidden = true;
  });

  // ── The heading ───────────────────────────────────────────────
  function greet() {
    const now = new Date();
    try {
      const zone = { timeZone: UNI.tz || "Asia/Kolkata" };
      const hour = Number(now.toLocaleString("en-GB", { ...zone, hour: "2-digit", hourCycle: "h23" }));
      const day = now.toLocaleDateString("en-GB", { ...zone, weekday: "long", day: "numeric", month: "long" });
      hello.textContent = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
      date.textContent = day.includes(",") ? day : day.replace(" ", ", ");
    } catch (_) {
      /* no time zone data in this browser: what the server wrote stands */
    }
  }
  setInterval(greet, 60000);

  // ── Smooth scrolling, while the dashboard is what is on screen ─
  function scrolling() {
    if (typeof Smooth === "undefined") return;
    if (screen.hidden || isMobile()) Smooth.unmount(screen);
    else Smooth.mount(screen);
  }
  new MutationObserver(scrolling).observe(screen, { attributes: true, attributeFilter: ["hidden"] });
  window.addEventListener("resize", scrolling);
  scrolling();

  return { sync, results: show };
})();
