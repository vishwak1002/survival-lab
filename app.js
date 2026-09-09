const root = document.documentElement;
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const darkPreference = window.matchMedia("(prefers-color-scheme: dark)");
const themeToggle = document.querySelector("[data-theme-toggle]");
const themeMeta = document.querySelector('meta[name="theme-color"]');

function activeTheme() {
  const saved = root.dataset.theme;
  if (saved === "dark" || saved === "light") return saved;
  return darkPreference.matches ? "dark" : "light";
}

function syncThemeControl() {
  const theme = activeTheme();
  themeToggle?.setAttribute("aria-label", `Switch to ${theme === "dark" ? "light" : "dark"} theme`);
  if (themeMeta) themeMeta.content = theme === "dark" ? "#11120f" : "#f2f2ed";
}

try {
  const storedTheme = localStorage.getItem("vk-theme");
  if (storedTheme === "light" || storedTheme === "dark") root.dataset.theme = storedTheme;
} catch {
  // Storage can be unavailable in locked-down browsing contexts.
}

syncThemeControl();

themeToggle?.addEventListener("click", () => {
  const nextTheme = activeTheme() === "dark" ? "light" : "dark";
  root.dataset.theme = nextTheme;
  try {
    localStorage.setItem("vk-theme", nextTheme);
  } catch {
    // Theme switching still works for the current page without persistence.
  }
  syncThemeControl();
});

darkPreference.addEventListener("change", () => {
  if (!root.dataset.theme) syncThemeControl();
});

const reveals = [...document.querySelectorAll(".reveal")];

if (reducedMotion.matches || !("IntersectionObserver" in window)) {
  reveals.forEach((element) => element.classList.add("is-visible"));
} else {
  const revealObserver = new IntersectionObserver(
    (entries, observer) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add("is-visible");
        observer.unobserve(entry.target);
      });
    },
    { threshold: 0.14, rootMargin: "0px 0px -7%" },
  );

  reveals.forEach((element) => revealObserver.observe(element));
}

const header = document.querySelector("[data-header]");
const hero = document.querySelector(".hero");

if (header && hero && "IntersectionObserver" in window) {
  const headerObserver = new IntersectionObserver(
    ([entry]) => header.classList.toggle("is-scrolled", !entry.isIntersecting),
    { rootMargin: "-72px 0px 0px", threshold: 0 },
  );
  headerObserver.observe(hero);
}

document.querySelectorAll(".spotlight").forEach((element) => {
  element.addEventListener("pointermove", (event) => {
    const bounds = element.getBoundingClientRect();
    element.style.setProperty("--spot-x", `${event.clientX - bounds.left}px`);
    element.style.setProperty("--spot-y", `${event.clientY - bounds.top}px`);
  });
});

const tilt = document.querySelector("[data-tilt]");

if (tilt && !reducedMotion.matches && window.matchMedia("(pointer: fine)").matches) {
  let frame;

  tilt.addEventListener("pointermove", (event) => {
    if (frame) cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const bounds = tilt.getBoundingClientRect();
      const x = (event.clientX - bounds.left) / bounds.width - 0.5;
      const y = (event.clientY - bounds.top) / bounds.height - 0.5;
      tilt.style.setProperty("--rx", `${y * -3.5}deg`);
      tilt.style.setProperty("--ry", `${x * 4.5}deg`);
    });
  });

  tilt.addEventListener("pointerleave", () => {
    if (frame) cancelAnimationFrame(frame);
    tilt.style.setProperty("--rx", "0deg");
    tilt.style.setProperty("--ry", "0deg");
  });
}
