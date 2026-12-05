package com.notesblog.service;

import com.notesblog.config.SiteUrls;
import com.notesblog.dto.NoteDetailDto;
import com.notesblog.dto.NoteSummaryDto;
import java.nio.charset.StandardCharsets;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.domain.Page;
import org.springframework.stereotype.Service;
import org.springframework.web.util.HtmlUtils;
import org.springframework.web.util.UriUtils;

/**
 * 爬虫预渲染页面的 HTML 模板。
 *
 * <p>只用 {@link StringBuilder} 手写而不是引入模板引擎：整页结构固定、字段少，
 * 多一层模板依赖不值得；与 {@code RssController}/{@code SitemapController} 的
 * 字符串拼装风格保持一致。所有动态值必须经过 {@link #esc(String)}。
 *
 * <p>不输出任何「生成时间」：同一 URL 的 HTML 必须只随内容变化，否则 ETag 每次都
 * 不同，协商缓存会永远失效。
 */
@Service
@RequiredArgsConstructor
public class SeoPageRenderer {

    private static final ZoneId ZONE = ZoneId.of("Asia/Shanghai");
    private static final DateTimeFormatter ISO_OFFSET = DateTimeFormatter.ISO_OFFSET_DATE_TIME;
    private static final DateTimeFormatter DATE = DateTimeFormatter.ofPattern("yyyy-MM-dd");
    private static final DateTimeFormatter DATE_TIME = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm");

    /** 列表页固定的每页条数，与公开 API 的默认值保持一致。 */
    public static final int PAGE_SIZE = PublicBlogService.DEFAULT_PAGE_SIZE;

    private final SiteUrls siteUrls;
    private final MarkdownRenderer markdownRenderer;

    @Value("${site.description:个人笔记与技术博客}")
    private String siteDescription;

    /** 预渲染列表页的查询参数。 */
    public record BlogQuery(String tag, String keyword, String sort, int page) {}

    public String home(List<NoteSummaryDto> latest) {
        String desc = trim(siteDescription, 160);
        StringBuilder body = new StringBuilder();
        body.append("<main>\n");
        body.append("<h1>").append(esc(siteUrls.title())).append("</h1>\n");
        body.append("<p class=\"site-description\">").append(esc(desc)).append("</p>\n");
        body.append("<p><a href=\"").append(esc(siteUrls.blogIndex())).append("\">所有文章</a></p>\n");
        body.append("<h2>最新文章</h2>\n");
        if (latest == null || latest.isEmpty()) {
            body.append("<p>还没有已发布文章。</p>\n");
        } else {
            body.append("<ul class=\"post-list\">\n");
            for (NoteSummaryDto post : latest) {
                body.append(postItem(post));
            }
            body.append("</ul>\n");
        }
        body.append("</main>\n");
        return page(siteUrls.title(), desc, "index, follow", siteUrls.home(), "website", List.of(), body.toString());
    }

    public String blogIndex(Page<NoteSummaryDto> posts, BlogQuery query) {
        boolean keywordSearch = hasText(query.keyword());
        String heading = "文章";
        if (hasText(query.tag())) heading = "标签：" + query.tag().trim();
        if (keywordSearch) heading = "搜索：" + query.keyword().trim();
        String title = heading + " · " + siteUrls.title();
        String desc = keywordSearch
                ? "在 " + siteUrls.title() + " 中搜索：" + query.keyword().trim()
                : trim(siteDescription, 160);
        // 搜索页不收录、但允许继续沿着链接抓正文；标签/分页页正常收录。
        String robots = keywordSearch ? "noindex, follow" : "index, follow";
        String canonical = canonicalListUrl(query);

        List<String> extras = new ArrayList<>();
        int page = posts.getNumber();
        int totalPages = posts.getTotalPages();
        if (!keywordSearch && totalPages > 1) {
            if (page > 0) {
                extras.add(linkRel("prev", listUrl(query, page - 1)));
            }
            if (page + 1 < totalPages) {
                extras.add(linkRel("next", listUrl(query, page + 1)));
            }
        }

        StringBuilder body = new StringBuilder();
        body.append("<main>\n");
        body.append("<h1>").append(esc(heading)).append("</h1>\n");
        if (!posts.hasContent()) {
            body.append("<p class=\"empty\">没有匹配的文章。</p>\n");
        } else {
            body.append("<ul class=\"post-list\">\n");
            for (NoteSummaryDto post : posts.getContent()) {
                body.append(postItem(post));
            }
            body.append("</ul>\n");
        }
        if (!keywordSearch && totalPages > 1) {
            body.append(pager(query, page, totalPages));
        }
        body.append("</main>\n");
        return page(title, desc, robots, canonical, "website", extras, body.toString());
    }

    public String article(NoteDetailDto post) {
        String title = post.title() == null ? "" : post.title();
        String description = firstNonBlank(post.summary(), markdownRenderer.plainText(post.contentMd(), 160), "");
        String canonical = siteUrls.post(post.slug());

        List<String> extras = new ArrayList<>();
        if (post.publishedAt() != null) {
            extras.add(metaProperty("article:published_time", iso(post.publishedAt())));
        }
        if (post.updatedAt() != null) {
            extras.add(metaProperty("article:modified_time", iso(post.updatedAt())));
        }
        if (post.tags() != null) {
            for (String tag : post.tags()) {
                extras.add(metaProperty("article:tag", tag));
            }
        }
        if (post.prev() != null) {
            extras.add(linkRel("prev", siteUrls.post(post.prev().slug())));
        }
        if (post.next() != null) {
            extras.add(linkRel("next", siteUrls.post(post.next().slug())));
        }

        StringBuilder body = new StringBuilder();
        body.append("<main>\n<article itemscope itemtype=\"https://schema.org/BlogPosting\">\n");
        body.append("<h1 itemprop=\"headline\">").append(esc(title)).append("</h1>\n");
        body.append("<p class=\"meta\">");
        if (post.publishedAt() != null) {
            body.append("<time itemprop=\"datePublished\" datetime=\"").append(esc(iso(post.publishedAt())))
                    .append("\">").append(esc(display(post.publishedAt()))).append("</time>");
        }
        if (post.updatedAt() != null) {
            body.append(" <meta itemprop=\"dateModified\" content=\"")
                    .append(esc(iso(post.updatedAt()))).append("\">");
        }
        appendTags(body, post.tags());
        body.append("</p>\n");
        if (hasText(description)) {
            body.append("<p class=\"summary\" itemprop=\"description\">").append(esc(description)).append("</p>\n");
        }
        body.append("<div class=\"content\" itemprop=\"articleBody\">\n")
                .append(markdownRenderer.render(post.contentMd()))
                .append("\n</div>\n");
        if (post.tags() != null && !post.tags().isEmpty()) {
            body.append("<p class=\"tags\">");
            appendTags(body, post.tags());
            body.append("</p>\n");
        }
        body.append(adjacent(post));
        body.append("</article>\n</main>\n");

        return page(title + " · " + siteUrls.title(), description, "index, follow", canonical, "article", extras,
                body.toString());
    }

    public String notFound() {
        String body = "<main>\n<h1>页面不存在</h1>\n"
                + "<p>链接可能已失效，或文章尚未发布。<a href=\"" + esc(siteUrls.blogIndex()) + "\">回到博客</a></p>\n"
                + "</main>\n";
        return page("页面不存在 · " + siteUrls.title(), "页面不存在", "noindex", null, "website", List.of(), body);
    }

    private String postItem(NoteSummaryDto post) {
        String url = siteUrls.post(post.slug());
        String summary = firstNonBlank(post.summary(), post.matchSnippet(), "");
        StringBuilder item = new StringBuilder();
        item.append("<li><article>\n");
        item.append("<h2><a href=\"").append(esc(url)).append("\">")
                .append(esc(post.title())).append("</a></h2>\n");
        if (hasText(summary)) {
            item.append("<p class=\"summary\">").append(esc(trim(summary, 120))).append("</p>\n");
        }
        item.append("<p class=\"meta\">");
        LocalDateTime published = post.publishedAt() != null ? post.publishedAt() : post.updatedAt();
        if (published != null) {
            item.append("<time datetime=\"").append(esc(iso(published))).append("\">")
                    .append(esc(display(published))).append("</time>");
        }
        appendTags(item, post.tags());
        item.append("</p>\n");
        item.append("</article></li>\n");
        return item.toString();
    }

    private String pager(BlogQuery query, int page, int totalPages) {
        StringBuilder nav = new StringBuilder("<nav class=\"pager\">\n");
        if (page > 0) {
            nav.append("<a rel=\"prev\" href=\"").append(esc(listUrl(query, page - 1))).append("\">上一页</a>\n");
        }
        nav.append("<span>第 ").append(page + 1).append(" / ").append(totalPages).append(" 页</span>\n");
        if (page + 1 < totalPages) {
            nav.append("<a rel=\"next\" href=\"").append(esc(listUrl(query, page + 1))).append("\">下一页</a>\n");
        }
        return nav.append("</nav>\n").toString();
    }

    private String adjacent(NoteDetailDto post) {
        if (post.prev() == null && post.next() == null) return "";
        StringBuilder nav = new StringBuilder("<nav class=\"adjacent\">\n");
        if (post.prev() != null) {
            nav.append("<a rel=\"prev\" href=\"").append(esc(siteUrls.post(post.prev().slug()))).append("\">← ")
                    .append(esc(post.prev().title())).append("</a>\n");
        }
        if (post.next() != null) {
            nav.append("<a rel=\"next\" href=\"").append(esc(siteUrls.post(post.next().slug()))).append("\">")
                    .append(esc(post.next().title())).append(" →</a>\n");
        }
        return nav.append("</nav>\n").toString();
    }

    private void appendTags(StringBuilder out, List<String> tags) {
        if (tags == null || tags.isEmpty()) return;
        for (String tag : tags) {
            out.append(" <a class=\"tag\" href=\"").append(esc(tagUrl(tag))).append("\">#")
                    .append(esc(tag)).append("</a>");
        }
    }

    private String tagUrl(String tag) {
        return siteUrls.blogIndex() + "?tag=" + enc(tag);
    }

    /** 规范地址：搜索页与热门排序都收敛到普通列表；标签与分页保留。 */
    private String canonicalListUrl(BlogQuery query) {
        List<String> params = new ArrayList<>();
        if (hasText(query.tag())) params.add("tag=" + enc(query.tag().trim()));
        if (query.page() > 0) params.add("page=" + query.page());
        return siteUrls.blogIndex() + (params.isEmpty() ? "" : "?" + String.join("&", params));
    }

    /** 翻页链接：保留 tag / keyword / sort / page。 */
    private String listUrl(BlogQuery query, int page) {
        List<String> params = new ArrayList<>();
        if (hasText(query.tag())) params.add("tag=" + enc(query.tag().trim()));
        if (hasText(query.keyword())) params.add("keyword=" + enc(query.keyword().trim()));
        if ("views".equalsIgnoreCase(query.sort())) params.add("sort=views");
        if (page > 0) params.add("page=" + page);
        return siteUrls.blogIndex() + (params.isEmpty() ? "" : "?" + String.join("&", params));
    }

    private String page(String title, String description, String robots, String canonical, String ogType,
            List<String> extras, String body) {
        String siteTitle = siteUrls.title();
        StringBuilder html = new StringBuilder(4096);
        html.append("<!DOCTYPE html>\n<html lang=\"zh-CN\">\n<head>\n");
        html.append("<meta charset=\"utf-8\">\n");
        html.append("<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n");
        html.append("<title>").append(esc(title)).append("</title>\n");
        html.append("<meta name=\"description\" content=\"").append(esc(description)).append("\">\n");
        html.append("<meta name=\"robots\" content=\"").append(esc(robots)).append("\">\n");
        // 爬虫页面是纸色主题；与前端 theme-color 对齐，移动端地址栏不跳色
        html.append("<meta name=\"theme-color\" content=\"#f6f3ec\">\n");
        if (canonical != null) {
            html.append("<link rel=\"canonical\" href=\"").append(esc(canonical)).append("\">\n");
        }
        html.append("<link rel=\"alternate\" type=\"application/rss+xml\" title=\"")
                .append(esc(siteTitle)).append("\" href=\"").append(esc(siteUrls.rss())).append("\">\n");
        String ogImage = siteUrls.base() + "/og-default.jpg";
        html.append("<meta property=\"og:site_name\" content=\"").append(esc(siteTitle)).append("\">\n");
        html.append("<meta property=\"og:title\" content=\"").append(esc(title)).append("\">\n");
        html.append("<meta property=\"og:description\" content=\"").append(esc(description)).append("\">\n");
        html.append("<meta property=\"og:type\" content=\"").append(esc(ogType)).append("\">\n");
        if (canonical != null) {
            html.append("<meta property=\"og:url\" content=\"").append(esc(canonical)).append("\">\n");
        }
        // 分享卡片：站点默认图（1200×630）。文章暂无专属配图，先全站共用。
        html.append("<meta property=\"og:image\" content=\"").append(esc(ogImage)).append("\">\n");
        html.append("<meta property=\"og:image:width\" content=\"1200\">\n");
        html.append("<meta property=\"og:image:height\" content=\"630\">\n");
        html.append("<meta property=\"og:image:alt\" content=\"")
                .append(esc(siteTitle)).append("：三维视觉研究笔记 · 大模型工程化实践\">\n");
        html.append("<meta name=\"twitter:card\" content=\"summary_large_image\">\n");
        html.append("<meta name=\"twitter:title\" content=\"").append(esc(title)).append("\">\n");
        html.append("<meta name=\"twitter:description\" content=\"").append(esc(description)).append("\">\n");
        html.append("<meta name=\"twitter:image\" content=\"").append(esc(ogImage)).append("\">\n");
        for (String extra : extras) {
            html.append(extra).append('\n');
        }
        html.append("<style>")
                .append("body{max-width:46rem;margin:2rem auto;padding:0 1rem;font:16px/1.7 -apple-system,"
                        + "BlinkMacSystemFont,\"Segoe UI\",\"PingFang SC\",\"Microsoft YaHei\",sans-serif;"
                        + "color:#1f2328;background:#fff}")
                .append("a{color:#0759c7;text-decoration:none}a:hover{text-decoration:underline}")
                .append("header,footer{color:#667085;font-size:.9rem;margin-bottom:1.5rem}")
                .append(".meta,.tags{color:#667085;font-size:.9rem}")
                .append(".tag{margin-left:.4rem}")
                .append("img{max-width:100%;height:auto}")
                .append("pre{overflow:auto;background:#f6f8fa;padding:12px;border-radius:6px}")
                .append("code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace}")
                .append(".math{background:#f6f8fa;padding:0 4px;border-radius:3px}")
                .append("table{border-collapse:collapse}td,th{border:1px solid #d0d7de;padding:4px 8px}")
                .append("blockquote{border-left:4px solid #d0d7de;margin-left:0;padding-left:1rem;color:#57606a}")
                .append("</style>\n</head>\n<body>\n");
        html.append("<header><a href=\"").append(esc(siteUrls.home())).append("\">").append(esc(siteTitle))
                .append("</a> · <a href=\"").append(esc(siteUrls.blogIndex())).append("\">博客</a></header>\n");
        html.append(body);
        html.append("<footer><a href=\"").append(esc(siteUrls.home())).append("\">").append(esc(siteTitle))
                .append("</a> · <a href=\"").append(esc(siteUrls.rss())).append("\">RSS</a></footer>\n");
        html.append("</body>\n</html>\n");
        return html.toString();
    }

    private static String linkRel(String rel, String href) {
        return "<link rel=\"" + rel + "\" href=\"" + esc(href) + "\">";
    }

    private static String metaProperty(String property, String content) {
        return "<meta property=\"" + esc(property) + "\" content=\"" + esc(content) + "\">";
    }

    private static String esc(String value) {
        return value == null ? "" : HtmlUtils.htmlEscape(value);
    }

    private static String enc(String value) {
        return UriUtils.encodeQueryParam(value, StandardCharsets.UTF_8);
    }

    private static String iso(LocalDateTime time) {
        return time.atZone(ZONE).format(ISO_OFFSET);
    }

    private static String display(LocalDateTime time) {
        return time.format(DATE_TIME);
    }

    private static boolean hasText(String value) {
        return value != null && !value.isBlank();
    }

    private static String firstNonBlank(String... values) {
        for (String value : values) {
            if (hasText(value)) return value.trim();
        }
        return "";
    }

    private static String trim(String value, int limit) {
        if (value == null) return "";
        String text = value.trim().replaceAll("\\s+", " ");
        return text.length() > limit ? text.substring(0, limit) + "…" : text;
    }
}
