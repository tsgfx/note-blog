package com.notesblog.service;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.commonmark.Extension;
import org.commonmark.ext.autolink.AutolinkExtension;
import org.commonmark.ext.gfm.strikethrough.StrikethroughExtension;
import org.commonmark.ext.gfm.tables.TablesExtension;
import org.commonmark.ext.task.list.items.TaskListItemsExtension;
import org.commonmark.node.Node;
import org.commonmark.parser.Parser;
import org.commonmark.renderer.html.HtmlRenderer;
import org.springframework.stereotype.Service;
import org.springframework.web.util.HtmlUtils;
import org.springframework.web.util.UriUtils;

/**
 * 服务端 Markdown 渲染，服务于爬虫预渲染（{@code /api/seo/**}）。
 *
 * <p>前端用 {@code markdown-it}（{@code html:false}、{@code linkify:true}、GFM 表格/删除线/
 * 任务列表）加 KaTeX。这里是给不执行 JS 的爬虫看的降级版本：语法集合尽量对齐，
 * 数学公式保留原文（KaTeX 无法在 Java 侧复现），代码块不做高亮。
 *
 * <p>安全边界与前端一致：{@code escapeHtml(true)} 让正文里的原始 HTML 变成文本，
 * {@code sanitizeUrls(true)} 挡掉 {@code javascript:}/{@code data:} 链接。
 *
 * <p>{@link Parser} 与 {@link HtmlRenderer} 构建一次即可多线程复用（官方文档明确保证）。
 */
@Service
public class MarkdownRenderer {

    private static final List<Extension> EXTENSIONS = List.of(
            TablesExtension.create(),
            StrikethroughExtension.create(),
            TaskListItemsExtension.create(),
            AutolinkExtension.create());

    private static final Parser PARSER = Parser.builder().extensions(EXTENSIONS).build();

    private static final HtmlRenderer RENDERER = HtmlRenderer.builder()
            .extensions(EXTENSIONS)
            .escapeHtml(true)
            .sanitizeUrls(true)
            .build();

    /** 与前端 {@code replaceWikiLinks} 完全一致的语法：[[标题]] / [[标题|别名]]。 */
    private static final Pattern WIKI_LINK = Pattern.compile("\\[\\[([^\\]|\\r\\n]+)(?:\\|([^\\]\\r\\n]+))?\\]\\]");

    /**
     * 数学公式占位符。前端 KaTeX 会把公式渲染成排版 HTML；服务端没有等价实现，
     * 用占位符保护起来，避免公式里的 {@code _}、{@code *}、{@code |} 被当成 Markdown
     * 语法破坏内容，渲染完再原样还原成等宽文本。
     */
    private static final Pattern MATH = Pattern.compile("\\$\\$[\\s\\S]*?\\$\\$|\\$[^$\\n]+?\\$");

    private static final char MATH_OPEN = '';
    private static final char MATH_CLOSE = '';

    private static final Pattern MATH_PLACEHOLDER =
            Pattern.compile("(\\d+)");

    /** 把 Markdown 渲染成可直接嵌入页面的 HTML；入参为空返回空串。 */
    public String render(String markdown) {
        if (markdown == null || markdown.isBlank()) return "";

        // 顺序与前端保持一致：先替换 wiki 链接，再处理公式（公式里即使含 | 也不会影响 wiki 链接）
        String transformed = replaceWikiLinks(markdown);
        ProtectedMath math = protectMath(transformed);

        Node document = PARSER.parse(math.text());
        String html = RENDERER.render(document);
        return restoreMath(html, math.segments());
    }

    /** 正文转纯文本，用于没有摘要时的 description 兜底（移植自前端 seo.ts）。 */
    public String plainText(String markdown, int limit) {
        if (markdown == null || markdown.isBlank()) return "";
        String text = markdown
                .replaceAll("(?s)```.*?```", " ")
                .replaceAll("(?s)~~~.*?~~~", " ")
                .replaceAll("(?s)\\$\\$.*?\\$\\$", " ")
                .replaceAll("(?s)\\\\\\[.*?\\\\\\]", " ")
                .replaceAll("\\$[^$\\n]+?\\$", " ")
                .replaceAll("(?s)\\\\\\(.*?\\\\\\)", " ")
                .replaceAll("`[^`]*`", " ")
                .replaceAll("!\\[[^\\]]*\\]\\([^)]*\\)", " ")
                .replaceAll("\\[([^\\]]*)\\]\\([^)]*\\)", "$1")
                .replaceAll("(?m)^\\s{0,3}(#{1,6}|>|[-*+]|\\d+\\.)\\s+", " ")
                .replaceAll("[#>*_`~|]", " ")
                .replaceAll("\\s+", " ")
                .trim();
        return text.length() > limit ? text.substring(0, limit) + "…" : text;
    }

    /** [[target|alias]] → [alias](/blog?keyword=encoded)，与前端 replaceWikiLinks 同规则。 */
    private static String replaceWikiLinks(String source) {
        Matcher matcher = WIKI_LINK.matcher(source);
        StringBuilder out = new StringBuilder();
        while (matcher.find()) {
            String target = matcher.group(1).trim();
            String alias = matcher.group(2) == null ? null : matcher.group(2).trim();
            String label = (alias == null || alias.isEmpty()) ? target : alias;
            String encoded = UriUtils.encodeQueryParam(target, StandardCharsets.UTF_8);
            String replacement = "[" + label + "](/blog?keyword=" + encoded + ")";
            matcher.appendReplacement(out, Matcher.quoteReplacement(replacement));
        }
        matcher.appendTail(out);
        return out.toString();
    }

    private static ProtectedMath protectMath(String source) {
        Matcher matcher = MATH.matcher(source);
        StringBuilder out = new StringBuilder();
        List<String> segments = new ArrayList<>();
        int index = 0;
        while (matcher.find()) {
            segments.add(matcher.group());
            matcher.appendReplacement(out, Matcher.quoteReplacement(MATH_OPEN + String.valueOf(index++) + MATH_CLOSE));
        }
        matcher.appendTail(out);
        return new ProtectedMath(out.toString(), segments);
    }

    private static String restoreMath(String html, List<String> segments) {
        Matcher matcher = MATH_PLACEHOLDER.matcher(html);
        StringBuilder out = new StringBuilder();
        while (matcher.find()) {
            int index = Integer.parseInt(matcher.group(1));
            String formula = index < segments.size() ? segments.get(index) : "";
            String replacement = "<code class=\"math\">" + HtmlUtils.htmlEscape(formula) + "</code>";
            matcher.appendReplacement(out, Matcher.quoteReplacement(replacement));
        }
        matcher.appendTail(out);
        return out.toString();
    }

    private record ProtectedMath(String text, List<String> segments) {}
}
