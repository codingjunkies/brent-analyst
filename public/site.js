// Shared by every page: helpers, top bar (scrolled state, mobile menu, active section), theme toggle, price ticker.
const $ = (id) => document.getElementById(id);
const DAY = 86400000;
const fmtDate = (ms, opts) => new Date(ms).toLocaleDateString("en-GB", { timeZone: "UTC", ...opts });
const longDate = (ms) => fmtDate(ms, { day: "numeric", month: "short", year: "numeric" });
function esc(s) { return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }

// ---------- top bar ----------
const nav = $("nav"), links = $("links"), burger = $("burger");
const onScroll = () => nav.classList.toggle("scrolled", scrollY > 8);
addEventListener("scroll", onScroll, { passive: true }); onScroll();
burger.onclick = () => { const open = links.classList.toggle("open"); burger.setAttribute("aria-expanded", open); };
links.addEventListener("click", (e) => { if (e.target.tagName === "A") { links.classList.remove("open"); burger.setAttribute("aria-expanded", "false"); } });
const navLinks = [...links.querySelectorAll("a")];
const markActive = (id) => navLinks.forEach((a) => a.classList.toggle("active", a.dataset.sec === id));
markActive(location.hash.slice(1) || document.querySelector("section.block")?.id);
const spy = new IntersectionObserver((entries) => {
  for (const en of entries) if (en.isIntersecting) markActive(en.target.id);
}, { rootMargin: "-40% 0px -55% 0px" });
document.querySelectorAll("section.block").forEach((s) => spy.observe(s));

// ---------- theme (dark by default; the choice is remembered) ----------
const THEME_BG = { dark: "#0B1220", light: "#F5F7FA" };
function setTheme(t) {
  document.documentElement.dataset.theme = t;
  document.querySelector('meta[name="theme-color"]').content = THEME_BG[t];
  $("theme").setAttribute("aria-label", t === "dark" ? "Switch to light mode" : "Switch to dark mode");
  try { localStorage.setItem("theme", t); } catch {}
  dispatchEvent(new Event("themechange"));
}
$("theme").onclick = () => setTheme(document.documentElement.dataset.theme === "light" ? "dark" : "light");
setTheme(document.documentElement.dataset.theme === "light" ? "light" : "dark");

// ---------- ticker: latest close vs previous trading day (same data the chart uses) ----------
window.pricesPromise = fetch("/api/prices").then((r) => r.json());
pricesPromise.then((d) => {
  const [, last] = d.rows.at(-1), [, prev] = d.rows.at(-2);
  const chg = (last / prev - 1) * 100;
  $("asof").innerHTML = `Brent <strong class="num">$${last.toFixed(2)}</strong> ` +
    `<span class="num ${chg >= 0 ? "up" : "down"}">${chg >= 0 ? "▲" : "▼"}${Math.abs(chg).toFixed(1)}%</span>` +
    `<span class="tAsOf"> · as of ${esc(d.as_of)}</span>`;
  if ($("asof2")) $("asof2").textContent = longDate(Date.parse(d.as_of));
  if ($("dataRange")) $("dataRange").textContent =
    `${longDate(Date.parse(d.rows[0][0]))} to ${longDate(Date.parse(d.rows.at(-1)[0]))} · ${d.rows.length.toLocaleString("en-GB")} trading days`;
}).catch(() => { $("asof").textContent = "Data unavailable"; });
