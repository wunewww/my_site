const theme = document.querySelector("#theme");
theme.hidden = false;
theme.addEventListener("click", () => {
  const root = document.documentElement;
  const dark = getComputedStyle(root).colorScheme === "dark";
  root.dataset.theme = dark ? "light" : "dark";
  try {
    localStorage.setItem("theme", root.dataset.theme);
  } catch {
    // Keep the selection for this page.
  }
});

const search = document.querySelector("#search");
const dialog = document.querySelector("dialog");
const input = dialog.querySelector("input");
const results = document.querySelector("#results");
let index;

function showResults() {
  results.replaceChildren();
  const query = input.value.trim().toLowerCase();
  if (!index || !query) return;

  const matches = [];
  for (const post of index) {
    const position = post.content.toLowerCase().indexOf(query);
    const score = post.title.toLowerCase().includes(query) ? 3
      : post.tags.some(tag => tag.toLowerCase().includes(query)) ? 2
      : position >= 0 ? 1 : 0;
    if (score) matches.push({ post, score, position });
  }
  matches.sort((a, b) => b.score - a.score);
  if (!matches.length) results.textContent = dialog.dataset.empty;
  for (const { post, position } of matches) {
    const link = document.createElement("a");
    link.href = post.url;
    link.textContent = post.title;
    const excerpt = document.createElement("small");
    const start = Math.max(0, position - 28);
    excerpt.textContent = (start ? "…" : "") + post.content.slice(start, start + 105) + "…";
    link.append(excerpt);
    results.append(link);
  }
}

search.hidden = false;
search.addEventListener("click", async () => {
  dialog.showModal();
  input.select();
  if (index) return;
  try {
    const response = await fetch(dialog.dataset.index);
    if (!response.ok) throw new Error(response.statusText);
    index = await response.json();
    showResults();
  } catch {
    results.textContent = dialog.dataset.error;
  }
});
input.addEventListener("input", showResults);

// Long translated clauses can span several lines. Anchor the note to the
// visible line and keep its entire width inside the viewport.
let active;
function hideNote() {
  active?.classList.remove("open");
  active = null;
}

function showNote(term, anchor) {
  hideNote();
  active = term;
  term.classList.add("open");
  const note = term.querySelector(".hint");
  const x = anchor.left + (anchor.width - note.offsetWidth) / 2;
  note.style.left = Math.max(12, Math.min(x, innerWidth - note.offsetWidth - 16)) + "px";
  const below = anchor.bottom + 8;
  const above = anchor.top - note.offsetHeight - 8;
  note.style.top = Math.max(8, below + note.offsetHeight < innerHeight ? below : above) + "px";
}

for (const term of document.querySelectorAll(".term")) {
  term.addEventListener("pointerenter", event => {
    if (event.pointerType === "mouse") showNote(term, term.getBoundingClientRect());
  });
  term.addEventListener("pointerleave", event => {
    if (event.pointerType === "mouse" && term !== document.activeElement) hideNote();
  });
  term.addEventListener("focus", () => showNote(term, term.getBoundingClientRect()));
  term.addEventListener("click", event => {
    const line = [...term.getClientRects()].find(r => event.clientY >= r.top && event.clientY <= r.bottom);
    showNote(term, line || term.getBoundingClientRect());
  });
  term.addEventListener("blur", hideNote);
}
document.addEventListener("keydown", event => {
  if (event.key === "Escape") hideNote();
});
document.addEventListener("pointerdown", event => {
  if (!active?.contains(event.target)) hideNote();
});
window.addEventListener("resize", hideNote);
window.addEventListener("scroll", hideNote);
