import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { SaxesParser } from "saxes";
import site from "../src/_data/site.js";

const read = path => readFileSync("_site/" + path, "utf8");
const pages = readdirSync("_site", { recursive: true }).filter(path => path.endsWith(".html"));

test("local links, images, stylesheets and scripts resolve", () => {
  for (const path of pages) {
    const html = read(path);
    assert.doesNotMatch(html, /{{<|{% tip|beian\.png|mailto:|fonts\.googleapis/);
    for (const [, attr, value] of html.matchAll(/ (src|href)="([^"]+)"/g)) {
      const url = new URL(value, site.origin + "/" + path);
      if (attr === "src") assert.equal(url.origin, site.origin);
      if (url.origin !== site.origin) continue;
      const file = decodeURIComponent(url.pathname) + (url.pathname.endsWith("/") ? "index.html" : "");
      assert.ok(existsSync("_site" + file), path + " → " + file);
    }
  }
});

function countElements(file, name) {
  let count = 0;
  const parser = new SaxesParser();
  parser.on("opentag", tag => { if (tag.name === name) count++; });
  parser.write(read(file)).close();
  return count;
}

test("the sitemap, feeds and search cover every public story", () => {
  assert.equal(countElements("sitemap.xml", "url"), pages.length - 2);
  for (const root of ["", "en/"]) {
    const posts = pages.filter(file => file.startsWith(root + "posts/") && file !== root + "posts/index.html");
    const index = JSON.parse(read(root + "search.json"));
    assert.equal(countElements(root + "index.xml", "item"), posts.length);
    assert.deepEqual(index.map(item => item.url.slice(1) + "index.html").sort(), posts.sort());
    assert.ok(index.every(item => item.content.length > 0));
    assert.equal(read(root + "index.html").match(/class="story"/g)?.length, Math.min(5, posts.length));
  }
});

test("original article URLs, dates, translations and glossary survive migration", () => {
  const slugs = ["上诉仲裁庭ds611----欧盟诉中国知识产权执法措施案", "ai能不能承载我的情感",
    "which-good-my-work", "法律英语常见缩写和非英语单词", "我期待的下一段旅行", "change-of-values",
    "中美日内瓦联合声明", "欧盟诉中国知识产权执法措施案", "折腾windows睡眠功能实录", "第一篇碎碎念"];
  for (const slug of slugs) assert.ok(read("posts/" + slug + "/index.html").includes("<article>"));
  for (const slug of [slugs[2], slugs[6]]) {
    assert.match(read("posts/" + slug + "/index.html"), /hreflang="en"/);
    assert.match(read("en/posts/" + slug + "/index.html"), /hreflang="zh-Hans"/);
  }
  assert.match(read("posts/which-good-my-work/index.html"), /2026年1月23日/);
  const decision = read("posts/" + slugs[0] + "/index.html");
  assert.equal(decision.match(/class="term"/g).length, 39);
  assert.match(decision, /本文可能包含由人工智能生成的内容/);
});

test("draft bundles stay out of production", () => {
  for (const slug of readdirSync("src/posts", { withFileTypes: true }).filter(item => item.isDirectory())) {
    const source = readFileSync("src/posts/" + slug.name + "/index.md", "utf8");
    if (/^draft: true$/m.test(source)) assert.ok(!existsSync("_site/posts/" + slug.name));
  }
});
