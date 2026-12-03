/**
 * UnivoChat — Attendance & Leave.
 *
 * Loaded after app.js and leans on its globals (apiGet, apiPost, formData,
 * API_BASE, State, AuthError, openModal, closeModal, openChat, showToast,
 * escHtml, escAttr, isMobile, writeToClipboard, flashCopied), and on scene.js for
 * the landscape on the day card.
 *
 * The server (ajax/attendance.php) decides everything that matters: what each
 * day shows, what may be changed, and what leave costs. This draws it. After
 * any change the month is read again rather than patched here.
 */
const Attendance = (() => {
  "use strict";

  const modal = $("attModal");
  const ui = {
    btn: $("attBtn"),
    tabs: $("attTabs"),
    body: $("attBody"),
    team: $("attTeam"),
    search: $("attSearch"),
    members: $("attMembers"),
    main: $("attMain"),
    sheet: $("attSheet"),
    back: $("attSheetBack"),
    live: $("attLive"),
  };

  const CODES = {
    P: "Present",
    L: "Casual Leave",
    WFH: "Work From Home",
    WO: "Week Off",
    H: "Holiday",
    CO: "Comp-off",
  };
  const LEAVES = { CL: "Casual Leave", CO: "Comp-off" };
  // Which balance each code draws on is the server's business; the order the
  // editor offers them in is ours: the everyday ones first.
  const ORDER = ["P", "WFH", "L", "CO", "WO", "H"];
  const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const WEEKDAYS_LONG = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

  let me = UNI.attendance; // { access, manage, admin, due, today }
  let stateAt = 0; // when `me` was last known for certain
  let view = "mine"; // mine | team | settings
  let uid = UNI.uid; // whose calendar is on screen
  let month = ""; // YYYY-MM
  let data = null; // the month payload
  let error = ""; // why there is no payload
  let denied = false;
  let token = 0; // drops answers to questions nobody is asking any more
  let team = null; // members list
  let teamError = "";
  let settings = null;
  let focusDate = ""; // the calendar cell the keyboard is on
  let pickDate = ""; // the day the dark pill and the landscape card are about
  let risen = false; // the sun comes up once each time the window opens
  let sheet = null; // { kind, opener, ... } while an editor is open

  // ── Small helpers ─────────────────────────────────────────────
  const num = (n) => String(Math.round(n * 100) / 100);
  const daysText = (n) => `${num(n)} day${Math.abs(n) === 1 ? "" : "s"}`;
  const pad = (n) => String(n).padStart(2, "0");
  const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parse = (s) => {
    const [y, m, d] = s.split("-").map(Number);
    return new Date(y, m - 1, d || 1);
  };
  const addDays = (s, n) => {
    const d = parse(s);
    d.setDate(d.getDate() + n);
    return iso(d);
  };
  const addMonths = (m, n) => {
    const d = parse(m + "-01");
    d.setMonth(d.getMonth() + n);
    return iso(d).slice(0, 7);
  };
  const longDate = (s) =>
    parse(s).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const monthName = (m) => parse(m + "-01").toLocaleDateString("en-GB", { month: "long", year: "numeric" });
  const inRange = (m) => m >= "2000-01" && m <= "2100-12";
  const open = () => !!modal && !modal.hidden;
  const dayOf = (date) => data && data.days.find((d) => d.date === date);

  const announce = (text) => {
    if (ui.live) ui.live.textContent = text;
  };

  /** A POST that asks before overdrawing a balance. Null when the answer is no. */
  async function post(fields) {
    const send = (extra) => apiPost("ajax/attendance.php", formData({ ...fields, ...extra }));
    try {
      return noteState(await send({}));
    } catch (err) {
      if (!(err.data && err.data.confirm)) throw err;
      if (!window.confirm(err.message)) return null;
      return noteState(await send({ force: 1 }));
    }
  }

  // ── What this account may do ──────────────────────────────────
  function noteState(reply) {
    if (reply && reply.state) applyState(reply.state);
    return reply;
  }

  function applyState(state) {
    stateAt = Date.now();
    const was = me;
    me = state;

    if (ui.btn) ui.btn.hidden = !(me.access || me.manage);
    document.querySelectorAll("[data-att-tile]").forEach((tile) => {
      tile.hidden = !(me.access || me.manage);
    });
    document.querySelectorAll("[data-att-note]").forEach((note) => {
      note.textContent = me.due ? "Today is not marked yet" : me.access ? "Your calendar and balances" : "Your team’s calendars";
      note.classList.toggle("is-due", !!me.due);
    });
    document.querySelectorAll("[data-att-remind]").forEach((bar) => {
      bar.hidden = !me.due;
    });
    if (!open()) return;

    if (was.access !== me.access || was.manage !== me.manage || was.admin !== me.admin) {
      renderTabs();
      if (!allowed(view)) show(me.access ? "mine" : me.manage ? "team" : "mine");
      else if (view === "mine" && uid === UNI.uid && was.access !== me.access) load();
    } else if (was.today !== me.today) {
      load(); // midnight passed with the calendar open
    }
  }

  /** A poll's answer. One that left before the last save knows less than we do. */
  function sync(state, askedAt) {
    if (askedAt < stateAt) return;
    applyState(state);
  }

  const allowed = (v) => (v === "mine" ? me.access : v === "team" ? me.manage : me.admin);

  // ── Opening ───────────────────────────────────────────────────
  function openModule() {
    show(me.access ? "mine" : me.manage ? "team" : "mine", me.today.slice(0, 7));
  }

  function openToday() {
    if (!modal) return;
    if (!me.access) {
      if (me.manage) openModule();
      return;
    }
    show("mine", me.today.slice(0, 7)).then(() => {
      if (open() && view === "mine" && dayOf(me.today)) openDay(me.today);
    });
  }

  /** Show one of the tabs. Resolves when what it shows has arrived. */
  function show(next, atMonth = "") {
    closeSheet(false);
    view = next;
    month = atMonth || month || me.today.slice(0, 7);
    focusDate = "";
    pickDate = "";
    if (modal.hidden) risen = false;
    data = null;
    error = "";
    denied = !allowed(next);
    if (modal.hidden) openModal(modal);
    ui.main.scrollTop = 0;
    renderTabs();

    ui.team.hidden = next !== "team" || denied;
    ui.body.classList.toggle("is-team", next === "team" && !denied);
    ui.body.classList.remove("has-member");

    if (denied) {
      render();
      return Promise.resolve();
    }
    if (next === "settings") {
      settings = null;
      render();
      return loadSettings();
    }
    if (next === "team") {
      uid = 0;
      render();
      return loadTeam();
    }
    uid = UNI.uid;
    render();
    return load();
  }

  function renderTabs() {
    const tabs = [...ui.tabs.querySelectorAll("[data-view]")];
    tabs.forEach((tab) => {
      tab.hidden = !allowed(tab.dataset.view);
      tab.setAttribute("aria-pressed", String(tab.dataset.view === view));
    });
    // One tab is not a choice.
    ui.tabs.hidden = tabs.filter((t) => !t.hidden).length < 2;
  }

  // ── Loading ───────────────────────────────────────────────────
  function load() {
    if (!uid) return Promise.resolve();
    const mine = ++token;
    ui.main.setAttribute("aria-busy", "true");

    return apiGet(`ajax/attendance.php?action=month&uid=${uid}&month=${month}`)
      .then((d) => {
        if (mine !== token) return;
        data = d;
        error = "";
        denied = false;
        noteState(d);
        if (mine === token) render();
      })
      .catch((err) => {
        if (mine !== token || err instanceof AuthError) return;
        denied = !!(err.data && err.data.denied);
        // Another month's days are not what was asked for.
        if (denied || (data && data.month !== month)) data = null;
        error = err.message || "The calendar could not be loaded.";
        render();
      })
      .finally(() => {
        if (mine === token) ui.main.removeAttribute("aria-busy");
      });
  }

  function loadTeam() {
    return apiGet("ajax/attendance.php?action=team")
      .then((d) => {
        team = d.members;
        teamError = "";
        noteState(d);
      })
      .catch((err) => {
        if (!(err instanceof AuthError)) teamError = err.message || "Members could not be loaded.";
      })
      .finally(() => {
        if (view === "team") {
          renderTeam();
          if (!uid) render();
        }
      });
  }

  function loadSettings() {
    return apiGet("ajax/attendance.php?action=settings")
      .then((d) => {
        settings = d;
        error = "";
      })
      .catch((err) => {
        if (!(err instanceof AuthError)) error = err.message || "Settings could not be loaded.";
      })
      .finally(() => {
        if (view === "settings") render();
      });
  }

  /** Back on the tab: pick up whatever changed meanwhile, but not under an editor. */
  function refresh() {
    if (!open() || sheet || State.signedOut || view === "settings") return;
    if (view === "team") loadTeam();
    load();
  }

  function goMonth(next, date = "") {
    if (!inRange(next)) return Promise.resolve();
    month = next;
    focusDate = date;
    pickDate = date;
    closeSheet(false);
    // The old month stays on screen, dimmed, until the new one is here.
    const title = ui.main.querySelector(".att-month");
    if (title) title.innerHTML = titleHtml(month);
    return load();
  }

  // ── Rendering ─────────────────────────────────────────────────
  function render() {
    if (!open()) return;
    // Redrawing must not take the keyboard away from whoever is using it.
    const active = document.activeElement;
    const key = active && ui.main.contains(active) ? active.dataset.k : "";

    ui.main.innerHTML = mainHtml();
    if (ui.main.querySelector(".att-scene")) risen = true;

    if (key) ui.main.querySelector(`[data-k="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
  }

  const notice = (name, title, text, action = "") => `
    <div class="att-notice">
      <div class="att-notice-icon">${icon(name, 26)}</div>
      <h3>${escHtml(title)}</h3>
      <p>${escHtml(text)}</p>
      ${action}
    </div>`;

  function mainHtml() {
    if (denied) {
      return notice("lock", "No access", view === "mine"
        ? "Attendance & Leave is not turned on for your account. Your manager or an admin can turn it on."
        : error || "You do not have access to this attendance.");
    }
    if (view === "settings") return settingsHtml();
    if (view === "team" && !uid) {
      return notice("users", "Choose a member", "Pick somebody from the list to see their calendar and leave.");
    }
    if (!data && error) {
      return notice("alert", "Could not load the calendar", error,
        '<button type="button" class="btn btn-primary btn-sm" data-act="retry">Try again</button>');
    }
    if (!data) return skeletonHtml();

    return (
      (error
        ? `<div class="alert alert-danger att-alert" role="alert">${escHtml(error)}
             <button type="button" class="btn btn-ghost btn-sm" data-act="retry">Try again</button></div>`
        : "") +
      (view === "team" ? personHtml() : "") +
      boardHtml()
    );
  }

  /** The month on the left, the day and the leave on the right; one column when there is no room. */
  function boardHtml() {
    if (!dayOf(focusDate)) focusDate = dayOf(data.today) ? data.today : data.days[0].date;
    if (!dayOf(pickDate)) pickDate = dayOf(data.today) ? data.today : "";
    return `
      <div class="att-layout">
        <div class="att-board">
          <div class="att-top"><h3 class="att-month" id="attMonth">${titleHtml(data.month)}</h3></div>
          ${legendHtml()}
          ${calendarHtml()}
          ${cardHtml("board")}
          ${barHtml()}
        </div>
        <div class="att-side">
          ${cardHtml("side")}
          ${balancesHtml()}
          ${toolsHtml()}
          ${agendaHtml()}
        </div>
      </div>`;
  }

  const titleHtml = (m) =>
    `<span class="att-year">${m.slice(0, 4)}</span> <span class="att-mname">${parse(m + "-01").toLocaleDateString("en-GB", { month: "long" })}</span>`;

  function skeletonHtml() {
    return `
      <div class="att-layout" role="status" aria-label="Loading the calendar">
        <div class="att-board is-loading"><div class="skeleton"></div><div class="skeleton"></div></div>
        <div class="att-side">${'<div class="att-bal skeleton"></div>'.repeat(3)}</div>
      </div>`;
  }

  function personHtml() {
    const m = data.member;
    const contact = m.manager_id && data.contact && data.contact.id === m.manager_id ? data.contact.name : "";
    const off = !m.enabled
      ? `<div class="alert alert-info att-alert">Access is off, so this is view only. All history is kept${
          m.active ? " and continues if you turn access on." : ". This account is not active."
        }</div>`
      : "";
    return `
      <div class="att-person">
        <button type="button" class="icon-btn att-back" data-act="members" data-k="members" title="All members" aria-label="All members">
          <svg width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.5" viewBox="0 0 24 24"><polyline points="15 18 9 12 15 6"/></svg>
        </button>
        <img src="${escAttr(m.avatar)}" alt="" class="avatar avatar-sm">
        <div class="att-person-name">
          <strong>${escHtml(m.name)}</strong>
          <span>@${escHtml(m.username)} · ${contact ? "Manager: " + escHtml(contact) : "No manager assigned"}</span>
        </div>
        <div class="att-person-tools">
          ${switchHtml(m.id, m.name, m.enabled, m.active || m.enabled, "person-switch", "Access")}
          <button type="button" class="btn btn-ghost btn-sm" data-act="leave" data-k="leave">${icon("gear")}Leave settings</button>
          ${m.enabled ? '<button type="button" class="btn btn-primary btn-sm" data-act="schedule" data-k="schedule">' + icon("plus") + 'Schedule leave</button>' : ""}
        </div>
      </div>${off}`;
  }

  function switchHtml(id, name, on, usable, key, label = "") {
    return `
      <button type="button" class="att-switch" role="switch" aria-checked="${on}" data-act="access" data-id="${id}"
              data-name="${escAttr(name)}" data-k="${key}" ${usable ? "" : "disabled"}
              aria-label="Attendance access for ${escAttr(name)}">
        ${label ? `<span class="att-switch-label">${label} ${on ? "on" : "off"}</span>` : ""}<span class="att-switch-track"></span>
      </button>`;
  }

  function balancesHtml() {
    const note = {
      CL: data.member.monthly ? `${daysText(data.member.monthly)} a month` : "No monthly days set",
      CO: "Earned for extra work",
    };
    return `<div class="att-balances">${Object.entries(data.balances)
      .map(([type, b]) => `
        <div class="att-bal ${type === "CO" ? "k-CO" : "k-L"}">
          <div class="att-bal-head">
            <span class="att-bal-name">${escHtml(b.label)}</span>
            <span class="att-bal-note">${escHtml(note[type])}</span>
          </div>
          <span class="att-bal-icon">${icon(type, 18)}</span>
          <dl>
            <div class="is-main"><dt>Available</dt><dd class="${b.available < 0 ? "is-low" : ""}">${num(b.available)}</dd></div>
            <div><dt>Used</dt><dd>${num(b.used)}</dd></div>
            <div><dt>Scheduled</dt><dd>${num(b.scheduled)}</dd></div>
          </dl>
        </div>`)
      .join("")}</div>`;
  }

  const ICONS = {
    CL: '<circle cx="12" cy="12" r="4.2"/><path d="M12 2v2.4M12 19.6V22M4.9 4.9l1.7 1.7M17.4 17.4l1.7 1.7M2 12h2.4M19.6 12H22M4.9 19.1l1.7-1.7M17.4 6.6l1.7-1.7"/>',
    CO: '<polyline points="22 4 22 10 16 10"/><path d="M19.8 15a8.6 8.6 0 11-2-8.9L22 10"/>',
    lock: '<rect x="4" y="11" width="16" height="10" rx="2.5"/><path d="M8 11V7a4 4 0 018 0v4"/>',
    users: '<path d="M17 21v-2a4 4 0 00-4-4H6a4 4 0 00-4 4v2"/><circle cx="9.5" cy="7" r="4"/><path d="M22 21v-2a4 4 0 00-3-3.9M16 3.1a4 4 0 010 7.8"/>',
    alert: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5M12 16.2v.1"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    gear: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2.2"/><circle cx="8" cy="17" r="2.2"/>',
    prev: '<polyline points="15 18 9 12 15 6"/>',
    next: '<polyline points="9 18 15 12 9 6"/>',
    chat: '<path d="M21 15a2 2 0 01-2 2H7l-4 4V5a2 2 0 012-2h14a2 2 0 012 2z"/>',
    copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1"/>',
    save: '<path d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
  };
  const icon = (name, size = 16) =>
    `<svg width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2.2" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;

  function barHtml() {
    return `
      <div class="att-bar">
        <button type="button" class="att-round" data-act="prev" data-k="prev" title="Previous month" aria-label="Previous month">${icon("prev", 20)}</button>
        <button type="button" class="att-bar-mid" data-act="today" data-k="today">Today</button>
        <button type="button" class="att-round" data-act="next" data-k="next" title="Next month" aria-label="Next month">${icon("next", 20)}</button>
      </div>`;
  }

  function toolsHtml() {
    const c = data.contact;
    return `
      <div class="att-tools">
        ${data.member.self && c
          ? `<button type="button" class="btn btn-ghost btn-sm" data-act="ask" data-k="ask" title="Message ${escAttr(c.name)}">${icon("chat")}Ask manager</button>` : ""}
        <button type="button" class="btn btn-ghost btn-sm" data-act="copy" data-k="copy">${icon("copy")}Copy table</button>
        <button type="button" class="btn btn-ghost btn-sm" data-act="export" data-k="export">${icon("save")}Download Excel</button>
      </div>`;
  }

  /** A status as a ring: solid when it happened, dashed when it is booked, dotted when nothing was marked. */
  const ring = (code, extra = "") => `<i class="att-ring k-${code || "none"} ${code ? "" : "is-unmarked"} ${extra}" aria-hidden="true"></i>`;

  /** Where a day stands, in words. Leave is named by its type. */
  const statusText = (d) =>
    d.code === "L" ? d.leave + (d.scheduled ? " (Scheduled)" : "") : d.status;

  /** What the rings mean, the code a spreadsheet uses, and how many there are this month. */
  function legendHtml() {
    const count = (test) => data.days.filter(test).length;
    const item = (mark, name, code, n) =>
      `<li class="${n ? "" : "is-zero"}">${mark}<span>${name}${code ? ` <em>${code}</em>` : ""}</span><b>${n}</b></li>`;
    return `<ul class="att-legend" aria-label="What the rings mean, and how many days of each this month">
      ${ORDER.map((c) => item(ring(c), CODES[c], c, count((d) => d.code === c && !d.scheduled))).join("")}
      ${item(ring(""), "Unmarked", "", count((d) => d.state === "unmarked"))}
      ${item(ring("L", "is-scheduled"), "Scheduled", "", count((d) => d.scheduled))}
    </ul>`;
  }

  /** The few words a cell has room for; the card beside it has the rest. */
  const SHORT = { P: "Present", WFH: "Home", L: "Leave", CO: "Comp-off", WO: "Off", H: "Holiday" };
  function dayText(d) {
    if (d.code === "H") return d.occasion || SHORT.H;
    if (d.code) return d.scheduled ? "Scheduled" : SHORT[d.code];
    return d.state === "unmarked" ? "Unmarked" : "";
  }

  function dayLabel(d) {
    return [
      longDate(d.date) + (d.date === data.today ? " (today)" : ""),
      statusText(d),
      d.occasion,
    ].filter(Boolean).join(", ");
  }

  function calendarHtml() {
    const lead = (parse(data.month + "-01").getDay() + 6) % 7; // Monday first
    const before = parse(addDays(data.month + "-01", -1)).getDate();

    const cells = [
      ...Array.from({ length: lead }, (_, i) => before - lead + 1 + i),
      ...data.days,
    ];
    for (let n = 1; cells.length % 7; n++) cells.push(n);

    let rows = "";
    for (let i = 0; i < cells.length; i += 7) {
      rows += `<div role="row" class="att-week">${cells.slice(i, i + 7).map(cellHtml).join("")}</div>`;
    }
    return `
      <div class="att-cal" role="grid" aria-labelledby="attMonth" id="attCal">
        <div role="row" class="att-week att-week-head">
          ${WEEKDAYS.map((w, i) => `<div role="columnheader" aria-label="${WEEKDAYS_LONG[i]}"><span>${w}</span></div>`).join("")}
        </div>
        <div role="rowgroup" class="att-weeks">${rows}</div>
      </div>`;
  }

  function cellHtml(d) {
    // A day of the month before or after: there to fill the week, not to press.
    if (typeof d === "number") return `<div class="att-day att-blank" role="gridcell" aria-hidden="true"><span class="att-num">${d}</span></div>`;
    const cls = [
      "att-day",
      d.code ? "k-" + d.code : d.state === "unmarked" ? "k-none" : "",
      d.date === data.today ? "is-today" : "",
      d.date === pickDate ? "is-picked" : "",
      d.scheduled ? "is-scheduled" : "",
      d.state === "unmarked" ? "is-unmarked" : "",
    ].join(" ");
    const text = dayText(d);
    const rings = [];
    if (d.code) rings.push(ring(d.code, d.scheduled ? "is-scheduled" : ""));
    else if (d.state === "unmarked") rings.push(ring(""));
    // Worked on a holiday: both are true, so both are shown.
    if (d.occasion && d.code && d.code !== "H") rings.push(ring("H"));
    return `
      <button type="button" role="gridcell" class="${cls}" data-date="${d.date}" data-k="d${d.date}"
              tabindex="${d.date === focusDate ? 0 : -1}" aria-label="${escAttr(dayLabel(d))}"
              aria-selected="${d.date === pickDate}"
              ${d.date === data.today ? 'aria-current="date"' : ""} title="${escAttr([statusText(d), d.occasion].filter(Boolean).join(" · "))}">
        <span class="att-num">${d.day}</span>
        <span class="att-rings">${rings.join("")}</span>
        <span class="att-day-text">${escHtml(text)}</span>
        <span class="att-code">${escHtml(d.code || (d.state === "unmarked" ? "–" : ""))}</span>
      </button>`;
  }

  // ── The landscape card: the chosen day, or the month ──────────
  function cardHtml(where) {
    return `
      <section class="att-scene ${risen ? "is-still" : ""}" data-card="${where}" aria-label="Chosen day">
        ${typeof Scene === "undefined" ? "" : Scene.html("calm")}
        <div class="att-scene-body">${cardBody(where)}</div>
      </section>`;
  }

  function cardBody(where) {
    const d = dayOf(pickDate);
    if (!d) {
      const marked = data.days.filter((x) => x.state === "marked").length;
      return `<p>${data.month.slice(0, 4)}</p><strong>${parse(data.month + "-01").toLocaleDateString("en-GB", { month: "long" })}</strong>
        <p>${marked ? `${marked} day${marked === 1 ? "" : "s"} marked` : "Choose a day to see it here"}</p>`;
    }
    const near = { [data.today]: "Today", [addDays(data.today, -1)]: "Yesterday", [addDays(data.today, 1)]: "Tomorrow" };
    const date = parse(d.date).toLocaleDateString("en-GB", { day: "numeric", month: "long" });
    const label = !d.options.length ? "Details" : d.state === "marked" ? "Change" : d.date > data.today ? "Schedule" : "Mark this day";
    return `
      <p>${near[d.date] || escHtml(d.weekday)}</p>
      <strong>${escHtml(d.code === "L" ? d.leave : d.status || "Nothing booked")}</strong>
      <p>${date}${d.scheduled ? " · Scheduled" : ""}${d.occasion ? " · " + escHtml(d.occasion) : ""}</p>
      <button type="button" class="att-scene-btn" data-act="open-day" data-k="open-${where}">${label}</button>`;
  }

  /** Another day was chosen: move the pill and rewrite the card, without redrawing the month. */
  function pick(date) {
    pickDate = date;
    ui.main.querySelectorAll(".att-day[data-date]").forEach((c) => {
      c.classList.toggle("is-picked", c.dataset.date === date);
      c.setAttribute("aria-selected", String(c.dataset.date === date));
    });
    ui.main.querySelectorAll("[data-card]").forEach((card) => {
      card.querySelector(".att-scene-body").innerHTML = cardBody(card.dataset.card);
    });
  }

  /** Names and bookings a small cell has no room for, spelt out under the month. */
  function agendaHtml() {
    const manage = data.member.manage && data.member.enabled;
    const holidays = data.days.filter((d) => d.off === "H" || (d.code === "H" && d.occasion));
    const up = data.upcoming;
    if (!holidays.length && !up.length) return "";

    return `
      <div class="att-agenda">
        ${up.length ? `
          <section aria-label="Upcoming leave">
            <h4>Upcoming leave</h4>
            <ul>${up.map((b, i) => `
              <li class="${b.type === "CO" ? "k-CO" : "k-L"}">
                ${ring(b.type === "CO" ? "CO" : "L", "is-scheduled")}
                <span class="att-agenda-text"><strong>${escHtml(b.when)}</strong> ${escHtml(b.label)} · ${daysText(b.days)}</span>
                ${manage && b.booking ? `
                  <button type="button" class="btn btn-ghost btn-sm" data-act="edit-booking" data-i="${i}" data-k="edit${i}"
                          aria-label="Edit ${escAttr(b.label)}, ${escAttr(b.when)}">Edit</button>
                  <button type="button" class="btn btn-ghost btn-sm att-danger" data-act="cancel-booking" data-i="${i}" data-k="cancel${i}"
                          aria-label="Cancel ${escAttr(b.label)}, ${escAttr(b.when)}">Cancel</button>` : ""}
              </li>`).join("")}</ul>
          </section>` : ""}
        ${holidays.length ? `
          <section aria-label="Holidays this month">
            <h4>Holidays this month</h4>
            <ul>${holidays.map((d) => `
              <li class="k-H">${ring("H")}<span class="att-agenda-text"><strong>${escHtml(d.weekday.slice(0, 3))}, ${d.day}</strong>
                ${escHtml(d.occasion || "Holiday")}</span></li>`).join("")}</ul>
          </section>` : ""}
      </div>`;
  }

  // ── Team list ─────────────────────────────────────────────────
  function renderTeam() {
    if (!team) {
      ui.members.innerHTML = teamError
        ? `<div class="empty-state">${escHtml(teamError)}<br>
             <button type="button" class="btn btn-ghost btn-sm" data-act="retry-team">Try again</button></div>`
        : '<div class="list-note"><span class="list-spinner"></span>Loading…</div>';
      return;
    }
    const words = ui.search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const shown = team.filter((m) => {
      const text = `${m.name} ${m.username} ${m.manager}`.toLowerCase();
      return words.every((w) => text.includes(w));
    });
    const key = document.activeElement && ui.members.contains(document.activeElement)
      ? document.activeElement.dataset.k : "";

    ui.members.innerHTML = shown.length
      ? shown.map((m) => `
          <div class="att-member ${m.id === uid ? "active" : ""}">
            <button type="button" class="att-member-open" data-act="member" data-id="${m.id}" data-k="m${m.id}"
                    ${m.id === uid ? 'aria-current="true"' : ""}>
              <img src="${escAttr(m.avatar)}" alt="" class="avatar avatar-sm">
              <span class="att-member-text">
                <strong>${escHtml(m.name)}${m.id === UNI.uid ? " (you)" : ""}</strong>
                <small>${escHtml(m.active ? m.today : "Account not active")}</small>
              </span>
            </button>
            ${switchHtml(m.id, m.name, m.enabled, m.active || m.enabled, "s" + m.id)}
          </div>`).join("")
      : `<div class="empty-state">${team.length ? "No members match your search." : "No members are assigned to you yet."}</div>`;

    if (key) ui.members.querySelector(`[data-k="${key}"]`)?.focus({ preventScroll: true });
  }

  function selectMember(id) {
    uid = id;
    data = null;
    error = "";
    denied = false;
    focusDate = "";
    pickDate = "";
    closeSheet(false);
    ui.body.classList.add("has-member");
    ui.main.scrollTop = 0;
    renderTeam();
    render();
    return load();
  }

  async function toggleAccess(btn) {
    const id = Number(btn.dataset.id);
    const name = btn.dataset.name;
    const on = btn.getAttribute("aria-checked") !== "true";
    if (!on && !window.confirm(`Turn off Attendance & Leave for ${name}? Their history is kept.`)) return;

    btn.disabled = true;
    try {
      await post({ action: "access", uid: id, enabled: on ? 1 : 0 });
      announce(`Access ${on ? "on" : "off"} for ${name}`);
      await loadTeam();
      if (view === "team" && uid !== id && on) await selectMember(id);
      else if (uid === id) await load();
      // The first thing a new member needs is an allocation.
      if (on && view === "team" && uid === id && data && !data.member.monthly) openLeave();
    } catch (err) {
      btn.disabled = false;
      if (!(err instanceof AuthError)) showToast("Not saved", err.message, "", 5000);
    }
  }

  // ── Editors: one sheet, filled in different ways ──────────────
  function openSheet(kind, html, extra = {}) {
    const opener = document.activeElement;
    sheet = { kind, opener: opener && modal.contains(opener) ? opener.dataset.k : "", ...extra };
    ui.sheet.className = `att-sheet att-sheet-${kind}`;
    ui.sheet.removeAttribute("style");
    ui.sheet.innerHTML = html;
    ui.sheet.hidden = false;
    ui.back.hidden = false;
    // Over to the sheet: what is behind it is not reachable until it closes.
    ui.body.inert = true;
    const first = ui.sheet.querySelector("input:checked") || ui.sheet.querySelector("input, select")
      || ui.sheet.querySelector(".att-sheet-foot .btn-primary") || ui.sheet.querySelector("button");
    if (first) first.focus({ preventScroll: true });
  }

  function closeSheet(restore = true) {
    if (!sheet) return;
    const { opener } = sheet;
    sheet = null;
    ui.sheet.hidden = true;
    ui.back.hidden = true;
    ui.body.inert = false;
    ui.sheet.innerHTML = "";
    if (restore && opener) {
      modal.querySelector(`[data-k="${CSS.escape(opener)}"]`)?.focus({ preventScroll: true });
    }
  }

  const sheetHead = (title, sub) => `
    <div class="att-sheet-grip" aria-hidden="true"></div>
    <div class="att-sheet-head">
      <div><h3 id="attSheetTitle">${escHtml(title)}</h3>${sub ? `<p>${sub}</p>` : ""}</div>
      <button type="button" class="icon-btn" data-act="close-sheet" title="Close" aria-label="Close">✕</button>
    </div>`;

  function sheetError(text) {
    const box = ui.sheet.querySelector(".modal-error");
    if (!box) return;
    box.textContent = text || "";
    box.hidden = !text;
  }

  /** Run a save from the sheet: one at a time, with its failure shown in place. */
  async function saving(btn, run) {
    if (btn.disabled) return;
    const label = btn.textContent;
    const opened = sheet;
    btn.disabled = true;
    btn.textContent = "Saving…";
    sheetError("");
    try {
      await run();
    } catch (err) {
      if (sheet === opened && !(err instanceof AuthError)) {
        sheetError(err.message || "That could not be saved. Please try again.");
      }
    } finally {
      if (btn.isConnected) {
        btn.disabled = false;
        btn.textContent = label;
      }
    }
  }

  // ── One day ───────────────────────────────────────────────────
  function openDay(date) {
    const d = dayOf(date);
    if (!d) return;
    focusDate = date;
    pick(date);
    const m = data.member;
    const canClear = m.manage && m.enabled && d.state === "marked";
    const canEdit = d.options.length > 0;
    const occasion = d.occasion;
    const bal = data.balances;

    let why = "";
    if (!canEdit) {
      if (!m.enabled) why = "Access is off, so this date is view only.";
      else if (d.date > data.today && !m.manage) why = d.scheduled
        ? "This leave is scheduled. Your manager can change it."
        : "You can mark this date when it arrives.";
      else if (d.off) why = "No leave is needed on this date.";
    }

    const status = `
      ${d.code ? ring(d.code, d.scheduled ? "is-scheduled" : "") : d.state === "unmarked" ? ring("") : ""}
      <span>${escHtml(statusText(d))}${occasion ? " · " + escHtml(occasion) : ""}</span>`;

    const options = ORDER.filter((c) => d.options.includes(c));
    const chosen = d.state === "marked" || d.options.includes(d.code) ? d.code : "";
    const left = { L: `${num(bal.CL.available)} left`, CO: `${num(bal.CO.available)} left` };

    openSheet("day", `
      ${sheetHead(longDate(date), view === "team" ? escHtml(m.name) : "")}
      <div class="att-sheet-body">
        <div class="att-now"><span class="att-now-label">Current status</span><span class="att-now-value">${status}</span></div>
        ${why ? `<p class="att-why">${escHtml(why)}</p>` : ""}
        ${canEdit ? `
          <fieldset class="att-options">
            <legend>${d.date > data.today ? "Schedule leave" : "Attendance"}</legend>
            ${options.map((c) => `
              <label class="att-option k-${c}"><input type="radio" name="attCode" value="${c}" ${c === chosen ? "checked" : ""}>
                <span>${ring(c)}<b>${CODES[c]}${left[c] ? `<em>${left[c]}</em>` : ""}</b></span></label>`).join("")}
          </fieldset>
          <div data-for="H" hidden>
            <label class="form-label" for="attOccasion">Occasion <span class="text-muted">(optional)</span></label>
            <input type="text" id="attOccasion" class="form-input" maxlength="100" value="${escAttr(occasion)}"
                   ${d.off === "H" && occasion ? "readonly" : ""}>
          </div>` : ""}
        ${d.changed ? `
          <div class="att-changed">Last changed by ${escHtml(d.changed.by)}, ${escHtml(d.changed.at)}
            <button type="button" class="att-link" data-act="history">History</button>
            <ol class="att-history" id="attHistory" hidden></ol>
          </div>` : canEdit && m.manage ? `
          <div class="att-changed"><button type="button" class="att-link" data-act="history">History</button>
            <ol class="att-history" id="attHistory" hidden></ol></div>` : ""}
      </div>
      <div class="att-sheet-foot">
        <div class="modal-error" role="alert" hidden></div>
        ${m.self && data.contact ? `<button type="button" class="btn btn-ghost btn-sm" data-act="ask-day">${icon("chat")}Ask manager</button>` : ""}
        ${canClear ? `<button type="button" class="btn btn-ghost btn-sm att-danger" data-act="clear-day">${d.scheduled ? "Cancel leave" : "Clear"}</button>` : ""}
        ${canEdit ? '<button type="button" class="btn btn-primary btn-sm" data-act="save-day">Save</button>'
                  : '<button type="button" class="btn btn-primary btn-sm" data-act="close-sheet">Close</button>'}
      </div>`, { date });

    sheet.opener = "d" + date;
    syncDayFields();
    placeSheet(date);
  }

  const picked = (name) => ui.sheet.querySelector(`input[name="${name}"]:checked`)?.value || "";

  function syncDayFields() {
    const code = picked("attCode");
    ui.sheet.querySelectorAll("[data-for]").forEach((box) => {
      box.hidden = box.dataset.for !== code;
    });
  }

  /** Beside the cell on a wide screen; the stylesheet docks it on a phone. */
  function placeSheet(date) {
    if (isMobile()) return;
    const cell = ui.main.querySelector(`[data-date="${date}"]`);
    if (!cell) return;
    cell.scrollIntoView({ block: "nearest" });
    const card = ui.sheet.offsetParent;
    const from = card.getBoundingClientRect();
    const at = cell.getBoundingClientRect();
    // The window may still be growing into place; undo its scale.
    const scale = from.width / card.offsetWidth || 1;
    const w = ui.sheet.offsetWidth;
    const h = ui.sheet.offsetHeight;
    const gap = 10;
    let left = (at.right - from.left) / scale + gap;
    if (left + w > card.offsetWidth - gap) left = (at.left - from.left) / scale - w - gap;
    left = Math.max(gap, Math.min(left, card.offsetWidth - w - gap));
    const top = Math.max(gap, Math.min((at.top - from.top) / scale, card.offsetHeight - h - gap));
    ui.sheet.style.left = left + "px";
    ui.sheet.style.top = top + "px";
  }

  function saveDay(btn) {
    const { date } = sheet;
    const code = picked("attCode");
    if (!code) return sheetError("Choose an attendance status.");
    const occasion = code === "H" ? ui.sheet.querySelector("#attOccasion")?.value.trim() || "" : "";

    return saving(btn, async () => {
      const ok = await post({ action: "mark", uid, date, code, leave_type: code === "L" ? "CL" : "", occasion });
      if (ok) await done(`${longDate(date)} saved as ${CODES[code]}`);
    });
  }

  function clearDay(btn) {
    const { date } = sheet;
    const d = dayOf(date);
    const text = d.scheduled ? "Cancel the leave on this date?" : "Clear this date? It goes back to unmarked.";
    if (!window.confirm(text)) return;
    return saving(btn, async () => {
      const ok = await post({ action: "clear", uid, date });
      if (ok) await done(d.scheduled ? "Leave cancelled" : "Date cleared");
    });
  }

  /** Saved: close, redraw, and say so to whoever cannot see it happen. */
  async function done(text) {
    closeSheet();
    announce(text);
    await load();
    if (view === "team") loadTeam();
  }

  function showHistory(btn) {
    const list = ui.sheet.querySelector("#attHistory");
    const opened = sheet;
    btn.disabled = true;
    apiGet(`ajax/attendance.php?action=history&uid=${uid}&date=${sheet.date}`)
      .then((d) => {
        if (sheet !== opened) return;
        btn.hidden = true;
        list.hidden = false;
        list.innerHTML = d.changes.length
          ? d.changes.map((c) => `<li>${escHtml(c.from)} → <strong>${escHtml(c.to)}</strong><small>${escHtml(c.by)}, ${escHtml(c.at)}</small></li>`).join("")
          : "<li>No changes recorded.</li>";
        placeSheet(sheet.date);
      })
      .catch((err) => {
        btn.disabled = false;
        if (sheet === opened) sheetError(err.message);
      });
  }

  /** The two leave types as a pair of tiles. */
  const typeTiles = (name, legend, chosen, balances) => `
    <fieldset class="att-options">
      <legend>${legend}</legend>
      ${Object.keys(LEAVES).map((t) => `
        <label class="att-option ${t === "CO" ? "k-CO" : "k-L"}"><input type="radio" name="${name}" value="${t}" ${t === chosen ? "checked" : ""}>
          <span>${ring(t === "CO" ? "CO" : "L")}<b>${LEAVES[t]}<em>${num(balances[t].available)} available</em></b></span></label>`).join("")}
    </fieldset>`;

  // ── Scheduling leave ──────────────────────────────────────────
  function openSchedule(booking = null) {
    const tomorrow = addDays(data.today, 1);
    const b = data.balances;
    openSheet("panel", `
      ${sheetHead(booking ? "Edit scheduled leave" : "Schedule leave", escHtml(data.member.name))}
      <div class="att-sheet-body">
        ${typeTiles("attPlanType", "Leave type", booking ? booking.type : "CL", b)}
        <div class="att-two">
          <div><label class="form-label" for="attFrom">From</label>
            <input type="date" id="attFrom" class="form-input" min="${data.today}" value="${booking ? booking.from : tomorrow}"></div>
          <div><label class="form-label" for="attTo">To</label>
            <input type="date" id="attTo" class="form-input" min="${data.today}" value="${booking ? booking.to : tomorrow}"></div>
        </div>
        <div class="att-plan" id="attPlan" role="status"></div>
      </div>
      <div class="att-sheet-foot">
        <div class="modal-error" role="alert" hidden></div>
        ${booking ? '<button type="button" class="btn btn-ghost btn-sm att-danger" data-act="cancel-plan">Cancel leave</button>' : ""}
        <button type="button" class="btn btn-primary btn-sm" data-act="save-plan" disabled>Save</button>
      </div>`, { booking });
    previewPlan();
  }

  const planFields = () => ({
    type: picked("attPlanType"),
    from: ui.sheet.querySelector("#attFrom").value,
    to: ui.sheet.querySelector("#attTo").value,
    booking: sheet.booking ? sheet.booking.booking : "",
  });

  let planToken = 0;
  function previewPlan() {
    const mine = ++planToken;
    const opened = sheet;
    const box = ui.sheet.querySelector("#attPlan");
    const save = ui.sheet.querySelector('[data-act="save-plan"]');
    const fields = planFields();
    save.disabled = true;
    sheetError("");
    if (!fields.from || !fields.to) {
      box.innerHTML = '<p class="att-why">Choose the start and end dates.</p>';
      return;
    }
    box.innerHTML = '<p class="att-why">Checking dates…</p>';

    apiGet("ajax/attendance.php?" + new URLSearchParams({ action: "preview", uid, ...fields }))
      .then((p) => {
        if (mine !== planToken || sheet !== opened) return;
        save.disabled = !p.total || p.conflicts.length > 0;
        box.innerHTML = `
          <div class="att-plan-total"><strong>${daysText(p.total)}</strong> of ${escHtml(LEAVES[fields.type])} will be charged.
            <span class="${p.available < 0 ? "is-low" : ""}">Balance after: ${num(p.available)}</span></div>
          ${p.conflicts.length ? `<div class="alert alert-danger att-alert">Some dates are already taken. Change the dates, or cancel what is booked first.</div>` : ""}
          <ul>${p.days.map((d) => `
            <li class="${d.charged ? "" : "is-skipped"}"><span>${escHtml(d.label)}</span>
              <span>${d.charged ? "1 day" : escHtml(d.note)}</span></li>`).join("")}</ul>`;
      })
      .catch((err) => {
        if (mine !== planToken || sheet !== opened || err instanceof AuthError) return;
        box.innerHTML = "";
        sheetError(err.message);
      });
  }

  function savePlan(btn) {
    const fields = planFields();
    return saving(btn, async () => {
      const ok = await post({ action: "schedule", uid, ...fields });
      if (ok) await done(`${daysText(ok.days)} of ${LEAVES[fields.type]} scheduled`);
    });
  }

  async function cancelBooking(b, btn) {
    if (!window.confirm(`Cancel ${b.label}, ${b.when}? ${daysText(b.days)} will go back to the balance.`)) return;
    const run = async () => {
      const ok = await post({ action: "cancel", uid, booking: b.booking });
      if (ok) await done(`${daysText(ok.days)} returned to ${b.label}`);
    };
    if (sheet) return saving(btn, run);
    try {
      await run();
    } catch (err) {
      if (!(err instanceof AuthError)) showToast("Not cancelled", err.message, "", 5000);
    }
  }

  // ── Leave settings for one member ─────────────────────────────
  function openLeave() {
    openSheet("panel", `
      ${sheetHead("Leave settings", escHtml(data.member.name))}
      <div class="att-sheet-body" id="attLeaveBody"><p class="att-why">Loading…</p></div>
      <div class="att-sheet-foot"><div class="modal-error" role="alert" hidden></div>
        <button type="button" class="btn btn-ghost btn-sm" data-act="close-sheet">Close</button></div>`);
    loadLeave();
  }

  function loadLeave(message = "") {
    const opened = sheet;
    return apiGet(`ajax/attendance.php?action=leave&uid=${uid}`)
      .then((d) => {
        if (sheet !== opened) return;
        ui.sheet.querySelector("#attLeaveBody").innerHTML = `
          ${message ? `<div class="alert alert-success att-alert" role="status">${escHtml(message)}</div>` : ""}
          <section>
            <label class="form-label" for="attMonthly">Monthly Casual Leave</label>
            <div class="att-row"><input type="number" id="attMonthly" class="form-input" min="0" max="31" step="0.5" inputmode="decimal" value="${num(d.monthly)}">
              <button type="button" class="btn btn-primary btn-sm" data-act="save-monthly">Save</button></div>
            <p class="att-why">Days credited each month, from ${escHtml(monthName(data.today.slice(0, 7)))}. Unused days carry forward.</p>
          </section>
          <section>
            ${typeTiles("attAdjType", "Add or remove days", "CL", d.balances)}
            <div class="att-two att-adjust">
              <input type="number" id="attAdjDays" class="form-input" step="0.5" min="-366" max="366" placeholder="e.g. 2 or -1" aria-label="Days to add, or a negative number to remove">
              <input type="text" id="attAdjNote" class="form-input" maxlength="160" placeholder="Reason (optional)" aria-label="Reason">
              <button type="button" class="btn btn-primary btn-sm" data-act="save-adjust">Add</button>
            </div>
            <p class="att-why">Use this for Comp-off earned and opening balances.</p>
          </section>
          ${me.admin ? `
          <section>
            <label class="form-label" for="attManager">Manager</label>
            <div class="att-row"><select id="attManager" class="form-input">
                <option value="0">None${d.default ? " (questions go to " + escHtml(d.default.name) + ")" : ""}</option>
                ${d.people.map((p) => `<option value="${p.id}" ${p.id === d.manager_id ? "selected" : ""}>${escHtml(p.name)}</option>`).join("")}
              </select>
              <button type="button" class="btn btn-primary btn-sm" data-act="save-manager">Save</button></div>
            <p class="att-why">The manager can see and edit this member’s attendance and leave, and receives their questions.</p>
          </section>` : ""}
          <section>
            <span class="form-label">Days given</span>
            ${d.credits.length ? `<ul class="att-credits">${d.credits.map((c) => `
              <li><strong>${escHtml(c.amount)}</strong><span>${escHtml(c.type)}${c.note ? `<small>${escHtml(c.note)}</small>` : ""}</span>
                <small>${escHtml(c.at)}${c.by ? "<br>" + escHtml(c.by) : ""}</small></li>`).join("")}</ul>`
              : '<p class="att-why">Nothing yet.</p>'}
          </section>`;
      })
      .catch((err) => {
        if (sheet === opened && !(err instanceof AuthError)) sheetError(err.message);
      });
  }

  function saveLeave(btn, fields, message) {
    ui.sheet.querySelector("#attLeaveBody .alert")?.remove(); // about the save before
    return saving(btn, async () => {
      const ok = await post({ uid, ...fields });
      if (!ok) return;
      await Promise.all([loadLeave(message), load()]);
      if (view === "team") loadTeam();
    });
  }

  // ── Settings ──────────────────────────────────────────────────
  function settingsHtml() {
    if (!settings) {
      return error
        ? notice("alert", "Could not load settings", error, '<button type="button" class="btn btn-primary btn-sm" data-act="retry">Try again</button>')
        : '<div class="list-note"><span class="list-spinner"></span>Loading…</div>';
    }
    const s = settings;
    return `
      <div class="att-settings">
        <div class="modal-error" id="attSettingsError" role="alert" hidden></div>
        ${s.note ? `<div class="alert ${s.warn ? "alert-info" : "alert-success"} att-alert" role="status">${escHtml(s.note)}</div>` : ""}
        <section class="att-panel">
          <h4>Default contact</h4>
          <p class="att-why">Attendance and leave questions go here when a member has no manager. This does not give access to anybody’s records.</p>
          <div class="att-row"><select id="attContact" class="form-input" aria-label="Default contact">
              ${s.contact ? "" : '<option value="0">Choose somebody…</option>'}
              ${s.people.map((p) => `<option value="${p.id}" ${s.contact && s.contact.id === p.id ? "selected" : ""}>${escHtml(p.name)}</option>`).join("")}
            </select>
            <button type="button" class="btn btn-primary btn-sm" data-act="save-contact" data-k="save-contact">Save</button></div>
        </section>
        <section class="att-panel">
          <h4>Weekly offs</h4>
          <p class="att-why">Days nobody is expected to work. Timezone: ${escHtml(s.timezone)}.</p>
          <div class="att-weekdays">${WEEKDAYS_LONG.map((name, i) => {
            const n = (i + 1) % 7;
            return `<label><input type="checkbox" name="attOff" value="${n}" ${s.week_offs.includes(n) ? "checked" : ""} aria-label="${name}"><span aria-hidden="true">${WEEKDAYS[i]}</span></label>`;
          }).join("")}</div>
          <button type="button" class="btn btn-primary btn-sm" data-act="save-offs" data-k="save-offs">Save weekly offs</button>
        </section>
        <section class="att-panel att-panel-wide">
          <h4>Holidays</h4>
          <p class="att-why">Days off for everybody. They show in every calendar.</p>
          <div class="att-row att-holiday-form">
            <input type="date" id="attHolDate" class="form-input" aria-label="Holiday date">
            <input type="text" id="attHolName" class="form-input" maxlength="100" placeholder="Occasion (optional)" aria-label="Occasion">
            <button type="button" class="btn btn-primary btn-sm" data-act="add-holiday" data-k="add-holiday">Add</button>
          </div>
          ${s.holidays.length ? `<ul class="att-holidays">${s.holidays.map((h) => `
            <li class="k-H">${ring("H")}<span class="att-agenda-text"><strong>${escHtml(h.label)}</strong> ${escHtml(h.name || "Holiday")}</span>
              <button type="button" class="btn btn-ghost btn-sm att-danger" data-act="del-holiday" data-date="${h.date}"
                      aria-label="Remove ${escAttr(h.name || "holiday")}, ${escAttr(h.label)}">Remove</button></li>`).join("")}</ul>`
            : '<p class="att-why">No holidays added yet.</p>'}
        </section>
      </div>`;
  }

  async function saveSetting(btn, fields, message) {
    btn.disabled = true;
    const box = $("attSettingsError");
    box.hidden = true;
    try {
      const r = await post(fields);
      await loadSettings();
      if (settings) {
        const stuck = r.stranded || [];
        settings.warn = stuck.length > 0;
        settings.note = stuck.length
          ? `${message} Leave is still booked on days that are now off. Cancel it under Team to give the days back: ${stuck.slice(0, 5).join("; ")}${stuck.length > 5 ? ` and ${stuck.length - 5} more` : ""}.`
          : message;
        render();
      }
      announce(message);
    } catch (err) {
      btn.disabled = false;
      if (err instanceof AuthError) return;
      box.textContent = err.message;
      box.hidden = false;
      box.scrollIntoView({ block: "nearest" });
    }
  }

  // ── Copy, Excel and messages ──────────────────────────────────
  /** A cell a spreadsheet would run as a formula is pasted as text instead. */
  const pasteSafe = (v) => (/^[=+\-@]/.test(v) ? "'" + v : v).replace(/[\t\r\n]+/g, " ");

  function copyTable(btn) {
    const rows = [data.columns, ...data.rows].map((r) => r.map((v) => pasteSafe(String(v))));
    const text = rows.map((r) => r.join("\t")).join("\r\n");
    const html = `<table>${rows.map((r, i) => `<tr>${r.map((v) =>
      i ? `<td>${escHtml(v)}</td>` : `<th>${escHtml(v)}</th>`).join("")}</tr>`).join("")}</table>`;

    writeToClipboard(text, html)
      .then(() => {
        flashCopied(btn);
        announce("Table copied");
        showToast("Copied", `${data.title} is ready to paste into Excel or Google Sheets.`, "", 3500);
      })
      .catch(() => showToast("Not copied", "The clipboard is not available in this browser.", "", 4000));
  }

  async function downloadExcel(btn) {
    btn.disabled = true;
    try {
      const res = await fetch(`${API_BASE}ajax/attendance_export.php?uid=${uid}&month=${data.month}`, { credentials: "same-origin" });
      if (!res.ok || !(res.headers.get("Content-Type") || "").includes("spreadsheetml")) {
        const d = await res.json().catch(() => null);
        if (d && d.auth === false) return handleSignedOut(d.error);
        throw new Error((d && d.error) || "The file could not be created.");
      }
      const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") || "");
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = name ? name[1] : `Attendance-${data.month}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch (err) {
      showToast("Not downloaded", err.message || "Please try again.", "", 5000);
    } finally {
      btn.disabled = false;
    }
  }

  /** Over to the manager's chat, with a draft to edit when a date is meant. */
  function askManager(date = "") {
    const contact = data.contact;
    if (!contact) return;
    let draft = "";
    if (date) {
      const d = dayOf(date);
      draft = `Hi ${contact.name.split(" ")[0]}, I have a question about my attendance on ${longDate(date)} (current status: ${statusText(d)}). `;
    }
    closeSheet(false);
    closeModal(modal);
    openChat(contact.id);
    if (!draft) return;

    // Whatever was already being written to them stays where it is.
    const box = el.messageInput;
    const gap = composerText().trim() ? "\n\n" : "";
    box.focus({ preventScroll: true });
    placeCaretAtEnd(box);
    insertTextAtCaret(gap + draft);
  }

  // ── Events ────────────────────────────────────────────────────
  /** The month on screen is on its way out: its days are not to be acted on. */
  const turning = () => !!data && data.month !== month;

  function onAction(btn) {
    const act = btn.dataset.act;
    if (turning() && ["copy", "export"].includes(act)) return;
    switch (act) {
      case "retry":
        error = "";
        render();
        return view === "settings" ? loadSettings() : load();
      case "retry-team":
        teamError = "";
        renderTeam();
        return loadTeam();
      case "prev":
      case "next":
        return goMonth(addMonths(month, act === "prev" ? -1 : 1));
      case "today":
        return goMonth(me.today.slice(0, 7), me.today);
      case "open-day":
        return !turning() && pickDate ? openDay(pickDate) : undefined;
      case "ask":
        return askManager();
      case "ask-day":
        return askManager(sheet.date);
      case "copy":
        return copyTable(btn);
      case "export":
        return downloadExcel(btn);
      case "members":
        uid = 0;
        data = null;
        token++;
        ui.body.classList.remove("has-member");
        renderTeam();
        return render();
      case "member":
        return selectMember(Number(btn.dataset.id));
      case "access":
        return toggleAccess(btn);
      case "leave":
        return openLeave();
      case "schedule":
        return openSchedule();
      case "edit-booking":
        return openSchedule(data.upcoming[btn.dataset.i]);
      case "cancel-booking":
        return cancelBooking(data.upcoming[btn.dataset.i]);
      case "close-sheet":
        return closeSheet();
      case "save-day":
        return saveDay(btn);
      case "clear-day":
        return clearDay(btn);
      case "history":
        return showHistory(btn);
      case "save-plan":
        return savePlan(btn);
      case "cancel-plan":
        return cancelBooking(sheet.booking, btn);
      case "save-monthly":
        return saveLeave(btn, { action: "allocation", days: $("attMonthly").value.trim() }, "Monthly Casual Leave saved.");
      case "save-adjust":
        return saveLeave(btn, {
          action: "adjust",
          type: picked("attAdjType"),
          days: $("attAdjDays").value.trim(),
          note: $("attAdjNote").value.trim(),
        }, "Balance updated.");
      case "save-manager":
        return saveLeave(btn, { action: "manager", manager_id: $("attManager").value }, "Manager saved.");
      case "save-contact":
        return saveSetting(btn, { action: "contact", contact_id: $("attContact").value }, "Default contact saved.");
      case "save-offs":
        return saveSetting(btn, {
          action: "week_offs",
          days: [...ui.main.querySelectorAll('input[name="attOff"]:checked')].map((i) => i.value).join(","),
        }, "Weekly offs saved.");
      case "add-holiday":
        return saveSetting(btn, { action: "holiday", date: $("attHolDate").value, name: $("attHolName").value.trim() }, "Holiday saved.");
      case "del-holiday":
        return saveSetting(btn, { action: "holiday_delete", date: btn.dataset.date }, "Holiday removed.");
    }
  }

  /** Arrow keys walk the month, and step into the next one at its edges. */
  function onGridKey(e) {
    const cell = e.target.closest("[data-date]");
    if (!cell || e.altKey || e.ctrlKey || e.metaKey) return;
    const date = cell.dataset.date;
    const dow = (parse(date).getDay() + 6) % 7;
    const step = {
      ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, Home: -dow, End: 6 - dow,
    }[e.key];

    let to = "";
    if (step !== undefined) to = addDays(date, step);
    else if (e.key === "PageUp" || e.key === "PageDown") {
      const m = addMonths(date.slice(0, 7), e.key === "PageUp" ? -1 : 1);
      const last = new Date(Number(m.slice(0, 4)), Number(m.slice(5)), 0).getDate();
      to = `${m}-${pad(Math.min(Number(date.slice(8)), last))}`;
    }
    if (!to) return;
    e.preventDefault();

    if (to.slice(0, 7) === data.month) return focusCell(to);
    goMonth(to.slice(0, 7), to).then(() => {
      if (data && data.month === to.slice(0, 7)) focusCell(to);
    });
  }

  function focusCell(date) {
    ui.main.querySelectorAll('.att-day[tabindex="0"]').forEach((c) => c.setAttribute("tabindex", "-1"));
    const cell = ui.main.querySelector(`[data-date="${date}"]`);
    if (!cell) return;
    focusDate = date;
    pick(date);
    cell.setAttribute("tabindex", "0");
    cell.focus();
  }

  function bind() {
    ui.btn.addEventListener("click", openModule);
    document.querySelectorAll("[data-att-remind]").forEach((bar) => bar.addEventListener("click", openToday));

    ui.tabs.addEventListener("click", (e) => {
      const tab = e.target.closest("[data-view]");
      if (tab && tab.dataset.view !== view) show(tab.dataset.view);
    });
    ui.search.addEventListener("input", renderTeam);

    modal.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-act]");
      if (btn && !btn.disabled) {
        onAction(btn);
        return;
      }
      const cell = e.target.closest(".att-day[data-date]");
      if (cell && !turning()) {
        focusCell(cell.dataset.date);
        openDay(cell.dataset.date);
      }
    });
    ui.back.addEventListener("click", () => closeSheet());
    ui.main.addEventListener("keydown", onGridKey);
    ui.sheet.addEventListener("change", (e) => {
      if (e.target.name === "attCode") {
        syncDayFields();
        sheetError("");
        placeSheet(sheet.date);
      }
      if (e.target.id === "attFrom") {
        const to = ui.sheet.querySelector("#attTo");
        if (!to.value || to.value < e.target.value) to.value = e.target.value;
      }
      if (e.target.name === "attPlanType" || ["attFrom", "attTo"].includes(e.target.id)) previewPlan();
    });
    ui.sheet.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" || e.target.tagName !== "INPUT" || e.isComposing) return;
      const save = ui.sheet.querySelector('[data-act="save-day"], [data-act="save-plan"]')
        || e.target.closest(".att-row, .att-adjust")?.querySelector("[data-act]");
      if (save && !save.disabled) {
        e.preventDefault();
        save.click();
      }
    });

    // Before app.js's own handler, which would close the whole window: Escape
    // takes the editor first. Tab stays inside the editor while it is open.
    document.addEventListener("keydown", (e) => {
      if (!open() || !sheet) return;
      if (e.key === "Escape") {
        e.stopImmediatePropagation();
        e.preventDefault();
        closeSheet();
        return;
      }
      if (e.key !== "Tab") return;
      const stops = [...ui.sheet.querySelectorAll("button, input, select")]
        .filter((n) => !n.disabled && n.offsetParent !== null);
      if (!stops.length) return;
      const first = stops[0];
      const last = stops[stops.length - 1];
      const inside = ui.sheet.contains(document.activeElement);
      if (e.shiftKey ? document.activeElement === first || !inside : document.activeElement === last || !inside) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    }, true);

    // Closing the window takes an open editor with it.
    new MutationObserver(() => {
      if (modal.hidden) closeSheet(false);
    }).observe(modal, { attributes: true, attributeFilter: ["hidden"] });

    window.addEventListener("resize", () => {
      if (!sheet || sheet.kind !== "day") return;
      ui.sheet.removeAttribute("style");
      placeSheet(sheet.date);
    });
  }

  if (modal) bind();

  return { sync, refresh, openToday };
})();
