export default {
  layout: "post.njk",
  lang: "zh",
  permalink({ page, lang }) {
    const slug = page.inputPath.split("/").at(-2);
    return (lang === "en" ? "/en/" : "/") + "posts/" + slug + "/";
  }
};
