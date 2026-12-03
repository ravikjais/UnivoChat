/**
 * UnivoChat — the weather card on the dashboard.
 *
 * Loaded after app.js and scene.js (apiGet, escHtml, Scene). The server works
 * out the city and asks for the weather (ajax/weather.php); the browser is never
 * asked where it is. The same answer fills every [data-weather] on the page.
 */
(() => {
  "use strict";

  const cards = [...document.querySelectorAll("[data-weather]")];
  if (!cards.length || typeof Scene === "undefined") return;

  const EVERY = 15 * 60 * 1000;
  let shown = "";
  let askedAt = 0;

  function paint(w) {
    const key = JSON.stringify(w);
    if (key === shown) return;
    shown = key;

    const night = !!(w && w.night);
    // Light words on the skies that are dark.
    const dark = night || (w && w.kind === "storm");
    cards.forEach((card) => {
      card.classList.toggle("is-dark", !!dark);
      card.hidden = !w && card.hasAttribute("data-weather-optional");
      card.innerHTML = Scene.html(w ? w.kind : "calm", night) + (w
        ? `<div class="wx">
             <p class="wx-city">${escHtml(w.city)}</p>
             <p class="wx-temp"><span class="sr-only">Temperature </span>${w.temp}<span>°C</span></p>
             <p class="wx-text">${escHtml(w.label)}</p>
             <p class="wx-range"><span class="sr-only">Highest </span><span aria-hidden="true">↑</span> ${w.high}°
               <span class="sr-only">, lowest </span><span aria-hidden="true">↓</span> ${w.low}°</p>
           </div>
           <a class="wx-by" href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">Open-Meteo</a>`
        : '<div class="wx"><p class="wx-text">Weather is not available right now</p></div>');
      card.removeAttribute("aria-busy");
    });
  }

  function ask() {
    askedAt = Date.now();
    return apiGet("ajax/weather.php")
      .then((d) => paint(d.weather || null))
      .catch(() => {
        if (!shown) paint(null); // an old answer is better than none
      });
  }

  setInterval(() => {
    if (!document.hidden) ask();
  }, EVERY);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && Date.now() - askedAt > EVERY) ask();
  });

  ask();
})();
