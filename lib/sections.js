import site from "../src/_data/site.js";

export function termUrl(lang, kind, term) {
  const slug = term.toLowerCase().trim().replace(/\s+/g, "-");
  return site[lang].root + kind + "/" + encodeURIComponent(slug) + "/";
}

// Build the navigable pages from the same published posts used by search and RSS.
export function sections(collection) {
  const pages = [];
  for (const lang of ["zh", "en"]) {
    const ui = site[lang];
    const posts = collection.getFilteredByGlob("src/posts/**/*.md")
      .filter(post => post.data.lang === lang)
      .sort((a, b) => Date.parse(b.data.published) - Date.parse(a.data.published));

    function add(kind, path, title, extra = {}) {
      pages.push({ lang, kind, path: ui.root + path, title, posts, ...extra });
    }
    add("home", "", "");
    add("posts", "posts/", ui.posts);
    add("404", "404.html", ui.missing);
    add("search", "search.json", "");
    add("rss", "index.xml", "");
    for (const kind of ["categories", "tags"]) {
      const names = new Set(posts.flatMap(post => post.data[kind] ?? []));
      const terms = [...names].sort((a, b) => a.localeCompare(b, ui.locale)).map(name => {
        const matches = posts.filter(post => post.data[kind]?.includes(name));
        const url = termUrl(lang, kind, name);
        add("term", decodeURIComponent(url.slice(ui.root.length)), name, { posts: matches, kindName: kind });
        return { name, url, count: matches.length };
      });
      add(kind, kind + "/", ui[kind], { terms });
    }
  }
  return pages;
}
