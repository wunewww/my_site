# 悠猊记事簿 · Uni's Notitia

[www.uniu.net.cn](https://www.uniu.net.cn/) 使用 Eleventy、Nunjucks、原生 CSS 和 JavaScript。Cloudflare Workers Static Assets 直接提供构建结果。

## 本地预览

推荐 Node.js 24 和 npm。在仓库根目录运行以下命令。

```sh
npm ci
npm run dev
```

打开 http://localhost:8080/ 。开发服务器包含草稿，输出到 `_preview/`，只供本地预览。

| 命令 | 用途 |
| --- | --- |
| `npm run build` | 清空并重新生成 `_site/`，排除草稿 |
| `npm test` | 生产构建，检查链接、订阅源、搜索索引、旧网址和草稿 |
| `npm run local` | 在本地构建并预览当前代码的发布效果，排除草稿，默认访问 http://localhost:8787/ |
| `npm run preview` | 将无草稿版本上传到 Cloudflare 生成远程预览链接，默认公开，不切换生产流量 |
| `npm run deploy -- --dry-run` | 检查 Cloudflare 打包，不上传 |
| `npm run deploy` | 使用已登录的 Cloudflare 账号发布到 `my-site` |

## 写文章

新建 `src/posts/first-snow/index.md`。目录名决定网址 `/posts/first-snow/`，发布后尽量保持不变。日期要加引号并保留写作时的时区。

```md
---
title: "第一场雪"
published: "2026-12-17T22:00:00+02:00"
draft: true
categories: ["日常"]
tags: ["碎碎念"]
---

正文。

![窗外](snow.webp)
```

将图片放在文章旁边。准备好后将 `draft` 改为 `false`。草稿仍然存在于 Git 历史中，公开仓库里的草稿也可被其他人阅读。

- 英文译文放在同目录的 `en.md`，添加 `lang: "en"` 并填写英文标题、分类和标签。译文引用原图时用 `/posts/first-snow/snow.webp`。两种语言通过共享目录配对，没有译文时语言按钮指向另一语言的首页。
- 双语提示写成 `{% tip "反诉禁令", "ASI" %}`，AI 内容说明写成 `{% disclaimer %}`。
- 单篇文章可在元数据中添加 `stylesheet: "timeline.css"`，样式表放在文章目录内。
- Markdown 先经过 Nunjucks。如果要在文章里展示模板语法，用 `{% raw %}` 和 `{% endraw %}` 包裹。

## 修改网站

| 要修改的内容 | 文件 |
| --- | --- |
| 个人介绍、站名、域名和双语界面 | `src/_data/site.js` |
| 头像 | `src/assets/img/avatar.webp` |
| 全站导航、页脚与搜索框 | `src/_includes/base.njk` |
| 首页、文章列表和分类页 | `src/_includes/listing.njk` |
| 文章布局 | `src/_includes/post.njk` |
| 颜色、字号、移动端和文章排版 | `src/assets/base.css`、`src/assets/article.css` |
| 搜索、主题和术语交互 | `src/assets/site.js`、`src/assets/theme.js` |
| 各语言的页面与分类集合 | `lib/sections.js` |
| 模板过滤器、短代码和附件复制 | `eleventy.config.js` |

首页显示最近五篇。搜索框首次打开时才请求当前语言的静态索引。文章、分类、归档与订阅无需客户端 JavaScript。站点使用系统字体和本地图片。

## 部署

`wrangler.jsonc` 保留现有 Worker 名称，Wrangler 执行 `npm run build` 并读取 `_site/`。在 Workers Builds 中选择预期的生产分支，使用 Node.js 24，确保开发依赖已安装。若需要显式构建命令可用 `npm ci && npm test`，部署命令为 `npm run deploy`。不要发布 `_preview/`。

如修改域名，请同步更新 `src/public/robots.txt`。中英文 RSS 分别位于 `/index.xml` 和 `/en/index.xml`。

文章沿用 [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)。仓库许可见 [LICENSE](LICENSE)。
