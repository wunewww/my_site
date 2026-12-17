import { cpSync, statSync } from "node:fs";
import { dirname } from "node:path";
import rss from "@11ty/eleventy-plugin-rss";
import highlight from "@11ty/eleventy-plugin-syntaxhighlight";
import { sections, termUrl } from "./lib/sections.js";

function escape(text) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

export default function (config) {
  config.addGlobalData("buildYear", new Date().getFullYear());
  config.addPlugin(rss);
  config.addPlugin(highlight);
  config.addPreprocessor("drafts", "md", data => {
    if (data.draft && process.env.ELEVENTY_RUN_MODE !== "serve") return false;
  });
  config.addPassthroughCopy({ "src/public": "/" });
  config.addPassthroughCopy("src/assets");
  // Copy only published bundles. A draft's images should not be public either.
  config.addWatchTarget("src/posts/");
  config.on("eleventy.after", ({ results }) => {
    for (const { inputPath, outputPath } of results) {
      if (!outputPath || !inputPath.endsWith("/index.md")) continue;
      cpSync(dirname(inputPath), dirname(outputPath), {
        recursive: true,
        filter: path => statSync(path).isDirectory() || /\.(png|jpe?g|webp|avif|gif|svg|css)$/i.test(path)
      });
    }
  });
  config.addCollection("sections", sections);
  config.addFilter("termUrl", termUrl);
  config.addFilter("localDate", (stamp, lang) => {
    const [y, m, d] = stamp.slice(0, 10).split("-");
    return lang === "zh" ? y + "年" + Number(m) + "月" + Number(d) + "日"
      : new Date(stamp.slice(0, 10)).toLocaleDateString("en-GB", { dateStyle: "medium", timeZone: "UTC" });
  });
  config.addFilter("translation", (posts, url) => {
    const target = url.startsWith("/en/") ? url.slice(3) : "/en" + url;
    return posts.find(post => post.url === target)?.url;
  });
  config.addFilter("feedHtml", (html, base) => html.replace(/ (src|href)="([^"]+)"/g,
    (_, attr, path) => ' ' + attr + '="' + new URL(path, base).href + '"'));
  config.addFilter("searchIndex", posts => JSON.stringify(posts.map(post => ({
    title: post.data.title, url: post.url, tags: post.data.tags ?? [],
    content: post.content.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim()
  }))));
  config.addShortcode("tip", (zh, en) =>
    '<span class="term" tabindex="0">' + escape(zh) +
    '<span class="hint" lang="en" role="tooltip">' + escape(en) + '</span></span>');
  config.addShortcode("disclaimer", () =>
    '<small class="notice">本文可能包含由人工智能生成的内容。</small>');
  return { dir: { input: "src" }, markdownTemplateEngine: "njk", templateFormats: ["md", "njk"] };
}
