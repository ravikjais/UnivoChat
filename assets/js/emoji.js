/**
 * UnivoChat — emoji: Univo's own faces, and the everyday ones beside them.
 *
 * Loaded before app.js. A face is one private character in the text (see
 * includes/uni_emoji.php); Faces draws it. EMOJI is the list the picker offers.
 */
const Faces = (() => {
  "use strict";

  const list = UNI.faces || [];
  const at = new Map(list.map((f, i) => [f.c, i]));
  const any = list.length ? new RegExp(`[${list[0].c}-${list[list.length - 1].c}]`, "g") : /(?!)/g;

  /** The picture, with its character inside it, so copied or read text is whole. */
  function tag(c, fixed = false) {
    const i = at.get(c);
    if (i === undefined) return c;
    return `<span class="uni" role="img" aria-label="${list[i].name}" title="${list[i].name}" style="--x:${i % 4};--y:${i >> 2}"${fixed ? ' contenteditable="false"' : ""}>${c}</span>`;
  }

  const has = (text) => String(text || "").search(any) >= 0;

  /** Escaped text in, text with pictures out. Never for an attribute. */
  const paint = (html) => String(html).replace(any, (c) => tag(c));

  /** For anywhere a picture cannot go: notifications, the clipboard. */
  const plain = (text) => String(text ?? "").replace(any, (c) => list[at.get(c)].plain);

  /** Draw the faces in what is already on the page. */
  function paintNode(root, fixed = false) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const found = [];
    for (let n; (n = walker.nextNode()); ) {
      if (has(n.nodeValue) && !n.parentElement.closest(".uni")) found.push(n);
    }
    found.forEach((n) => {
      const box = document.createElement("span");
      box.textContent = n.nodeValue;
      box.innerHTML = box.innerHTML.replace(any, (c) => tag(c, fixed));
      n.replaceWith(...box.childNodes);
    });
    if (fixed) root.querySelectorAll(".uni").forEach((n) => n.setAttribute("contenteditable", "false"));
    return found.length;
  }

  /** One to three faces and nothing else: drawn large. */
  const alone = (text) => {
    const t = String(text || "").trim();
    return has(t) && t.replace(any, "").trim() === "" && t.match(any).length <= 3;
  };

  return { list, tag, has, paint, plain, paintNode, alone };
})();

/** The everyday emoji, as "emoji words" pairs. */
const EMOJI = (() => {
  const groups = {
    "Smileys": "😀 grin happy,😃 happy smile,😄 laugh smile,😁 beam grin,😆 laugh,😅 sweat relief,🤣 rofl laugh,😂 joy tears laugh,🙂 smile,🙃 upside down,😉 wink,😊 blush smile,😇 angel,🥰 love hearts,😍 heart eyes love,🤩 star struck wow,😘 kiss,😗 kiss,😚 kiss,😋 yum tasty,😛 tongue,😜 wink tongue,🤪 crazy,😝 tongue,🤑 money,🤗 hug,🤭 giggle oops,🤫 quiet shh,🤔 think hmm,🤐 zip,🤨 eyebrow doubt,😐 neutral,😑 blank,😶 silent,😏 smirk,😒 unamused,🙄 eye roll,😬 grimace awkward,😌 relieved calm,😔 sad pensive,😪 sleepy,🤤 drool,😴 sleep,😷 mask sick,🤒 fever ill,🤕 hurt,🤢 sick,🤧 sneeze,🥵 hot,🥶 cold,😵 dizzy,🤯 mind blown,🤠 cowboy,🥳 party celebrate,😎 cool,🤓 nerd,🧐 monocle,😕 confused,😟 worried,🙁 frown,😮 wow surprised,😯 hushed,😲 astonished,😳 flushed,🥺 please,😦 frown,😨 fear,😰 anxious,😥 sad,😢 cry sad,😭 sob cry,😱 scream,😖 upset,😣 struggle,😞 disappointed,😓 sweat,😩 weary,😫 tired,🥱 yawn bored,😤 huff,😡 angry,😠 angry,🤬 swear,😈 devil,👻 ghost,🤖 robot,💩 poop",
    "Hands and people": "👍 thumbs up yes good,👎 thumbs down no,👌 ok,✌️ peace,🤞 luck,🤟 love,🤘 rock,🤙 call me,👈 left,👉 right,👆 up,👇 down,☝️ one,✋ stop high five,👋 wave hello bye,👏 clap,🙌 hooray,👐 open hands,🤝 handshake deal,🙏 thanks please pray,💪 strong,✍️ write,👀 eyes look,🧠 brain,🤦 facepalm,🤷 shrug,🙋 question hand,🙇 bow sorry,💁 info,🙅 no,🙆 ok,🏃 run,🚶 walk,💃 dance,🕺 dance,🧑‍💻 laptop work,👨‍👩‍👧 family,👶 baby,👑 crown",
    "Hearts": "❤️ heart love red,🧡 heart orange,💛 heart yellow,💚 heart green,💙 heart blue,💜 heart purple,🖤 heart black,🤍 heart white,🤎 heart brown,💔 broken heart,❣️ heart,💕 hearts,💞 hearts,💓 heart beat,💗 heart,💖 heart sparkle,💘 heart arrow,💝 heart gift,💯 hundred perfect,💥 boom,💫 dizzy star,✨ sparkle,🔥 fire hot,⭐ star,🌟 star glow",
    "Nature and food": "🐶 dog,🐱 cat,🐭 mouse,🐰 rabbit,🦊 fox,🐻 bear,🐼 panda,🐯 tiger,🦁 lion,🐮 cow,🐷 pig,🐵 monkey,🙈 see no evil,🐔 chicken,🐧 penguin,🦋 butterfly,🐢 turtle,🐘 elephant,🌹 rose,🌸 blossom,🌻 sunflower,🌷 tulip,🌱 plant,🌳 tree,🍀 luck clover,☀️ sun,🌙 moon,⛅ cloud,🌧️ rain,❄️ snow,🌈 rainbow,🍎 apple,🍌 banana,🍓 strawberry,🍇 grapes,🥭 mango,🍉 watermelon,🍕 pizza,🍔 burger,🍟 fries,🍜 noodles,🍛 curry rice,🍰 cake,🎂 birthday cake,🍫 chocolate,🍩 donut,🍪 cookie,🍿 popcorn,☕ coffee tea,🍵 tea,🥤 drink,🍻 cheers",
    "Activities and travel": "🎉 party celebrate,🎊 confetti,🎈 balloon,🎁 gift present,🏆 trophy win,🥇 gold first,🏅 medal,⚽ football,🏏 cricket,🏀 basketball,🏸 badminton,🎮 game,🎯 target goal,🎨 art,🎵 music,🎤 sing,🎧 headphones,🎬 film,📷 camera,🚗 car,🚕 taxi,🚌 bus,🚲 bicycle,🏍️ bike,✈️ plane travel,🚀 rocket launch,🚆 train,🏠 home,🏢 office,🏥 hospital,🏖️ beach,⛰️ mountain,🪔 diya diwali,🕌 mosque,🛕 temple,⛪ church",
    "Things and signs": "✅ done tick yes,✔️ tick,❌ no cross,❓ question,❗ important,⚠️ warning,🚫 no,💡 idea,📌 pin,📎 clip,📝 note write,📅 calendar,📈 up chart,📉 down chart,📊 chart,📁 folder,📧 mail,📞 phone,📱 mobile,💻 laptop,🖥️ computer,🖨️ print,⌨️ keyboard,🔗 link,🔒 lock,🔑 key,🔔 bell,⏰ alarm,⏳ wait time,⌛ time,💰 money,💵 cash,💳 card,🛒 cart shop,📦 box,🔧 fix tool,⚙️ settings,🧪 test,💊 medicine,🗑️ bin delete,♻️ recycle,➕ plus,➖ minus,➡️ right,⬅️ left,⬆️ up,⬇️ down,🔄 refresh,🆗 ok,🆕 new,🔴 red,🟡 yellow,🟢 green,🔵 blue",
  };
  return Object.entries(groups).map(([name, text]) => ({
    name,
    items: text.split(",").map((pair) => {
      const cut = pair.indexOf(" ");
      return { c: pair.slice(0, cut), words: pair.slice(cut + 1) };
    }),
  }));
})();

/** The picker's Emoji tab: what was used last, Univo's faces, then the rest. */
const EmojiTab = (() => {
  "use strict";

  const KEY = "uni_recent_emoji";
  const MAX = 16;

  function recent() {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) || "[]");
      return Array.isArray(saved) ? saved.filter((c) => typeof c === "string" && c.length <= 16).slice(0, MAX) : [];
    } catch (_) {
      return [];
    }
  }
  function remember(c) {
    try {
      localStorage.setItem(KEY, JSON.stringify([c, ...recent().filter((x) => x !== c)].slice(0, MAX)));
    } catch (_) {
      /* a private window keeps none */
    }
  }

  const named = new Map();
  EMOJI.forEach((g) => g.items.forEach((e) => named.set(e.c, e.words.split(" ")[0])));
  Faces.list.forEach((f) => named.set(f.c, f.name));

  const tile = (c) =>
    `<button type="button" class="em-tile${Faces.has(c) ? " is-uni" : ""}" data-em="${escAttr(c)}" title="${escAttr(named.get(c) || "")}" aria-label="${escAttr(named.get(c) || "Emoji")}">${Faces.paint(escHtml(c))}</button>`;
  const section = (name, chars, cls = "") =>
    chars.length ? `<section class="em-sec ${cls}"><h3>${escHtml(name)}</h3><div class="em-grid">${chars.map(tile).join("")}</div></section>` : "";

  function html(query) {
    const q = String(query || "").trim().toLowerCase();
    if (!q) {
      return (
        section("Used recently", recent()) +
        section("Univo", Faces.list.map((f) => f.c), "em-uni") +
        EMOJI.map((g) => section(g.name, g.items.map((e) => e.c))).join("")
      );
    }
    const hit = (words) => words.toLowerCase().split(" ").some((w) => w.startsWith(q)) || words.toLowerCase().includes(q);
    const ours = Faces.list.filter((f) => hit(f.name + " " + f.words)).map((f) => f.c);
    const rest = EMOJI.flatMap((g) => g.items.filter((e) => hit(e.words)).map((e) => e.c));
    return section("Univo", ours, "em-uni") + section("Emoji", [...new Set(rest)]) || `<div class="mp-state"><p>No emoji for “${escHtml(q)}”.</p></div>`;
  }

  /** Arrow keys: along the row, and to the nearest one above or below. */
  function move(from, key) {
    const all = [...from.closest(".mp-grid").querySelectorAll(".em-tile")];
    const i = all.indexOf(from);
    if (key === "ArrowLeft" || key === "ArrowRight") {
      all[i + (key === "ArrowLeft" ? -1 : 1)]?.focus();
      return;
    }
    const a = from.getBoundingClientRect();
    const down = key === "ArrowDown";
    let best = null;
    all.forEach((n) => {
      const r = n.getBoundingClientRect();
      const far = down ? r.top - a.bottom : a.top - r.bottom;
      if (far < -2) return;
      const score = far * 4 + Math.abs(r.left + r.width / 2 - (a.left + a.width / 2));
      if (!best || score < best[0]) best = [score, n];
    });
    best?.[1].focus();
  }

  return { html, remember, move };
})();
