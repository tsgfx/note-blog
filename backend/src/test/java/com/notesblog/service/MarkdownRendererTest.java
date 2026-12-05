package com.notesblog.service;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

/** 服务端 Markdown 渲染：语法对齐前端 markdown-it，原始 HTML 一律转义。 */
class MarkdownRendererTest {

    private final MarkdownRenderer renderer = new MarkdownRenderer();

    @Test
    @DisplayName("基础块级语法：标题、段落、表格、删除线、任务列表")
    void rendersGfmBlocks() {
        String html = renderer.render("""
                ## 二级标题

                段落文字

                | 列一 | 列二 |
                | --- | --- |
                | a | b |

                ~~删除~~

                - [x] 完成项
                """);

        assertThat(html).contains("<h2>二级标题</h2>");
        assertThat(html).contains("<table>");
        assertThat(html).contains("<del>删除</del>");
        assertThat(html).contains("type=\"checkbox\"");
    }

    @Test
    @DisplayName("autolink 与前端 linkify 对齐")
    void linkifiesBareUrls() {
        String html = renderer.render("访问 https://example.com 看看");

        // commonmark 的 autolink 会加 rel="nofollow"（显式 Markdown 链接不加）
        assertThat(html).contains("<a rel=\"nofollow\" href=\"https://example.com\">https://example.com</a>");
    }

    @Test
    @DisplayName("wiki 链接：[[标题]] / [[标题|别名]] 转成博客搜索链接")
    void convertsWikiLinks() {
        String html = renderer.render("参见 [[另一篇]] 和 [[原文标题|别名]]");

        assertThat(html).contains("/blog?keyword=%E5%8F%A6%E4%B8%80%E7%AF%87");
        assertThat(html).contains(">别名</a>");
    }

    @Test
    @DisplayName("正文里的原始 HTML 被转义，不能注入 <script>")
    void escapesRawHtml() {
        String html = renderer.render("你好 <script>alert(1)</script> 结束");

        assertThat(html).contains("&lt;script&gt;");
        assertThat(html).doesNotContain("<script>");
    }

    @Test
    @DisplayName("危险协议链接被清理")
    void sanitizesDangerousUrls() {
        String html = renderer.render("[点我](javascript:alert(1))");

        assertThat(html).doesNotContain("javascript:");
    }

    @Test
    @DisplayName("数学公式保留原文，且公式内的 _ * 不参与 Markdown 解析")
    void protectsMath() {
        String html = renderer.render("公式 $x_i * y_j$ 和 $$\\sum_i x_i$$ 都要保留");

        assertThat(html).contains("<code class=\"math\">$x_i * y_j$</code>");
        assertThat(html).contains("<code class=\"math\">$$\\sum_i x_i$$</code>");
        assertThat(html).doesNotContain("<em>");
    }

    @Test
    @DisplayName("wiki 别名里含 $ 不会触发正则替换异常")
    void wikiAliasWithDollarSign() {
        String html = renderer.render("[[另一篇|$x$]]");

        assertThat(html).contains("<code class=\"math\">$x$</code>");
    }

    @Test
    @DisplayName("空输入返回空串")
    void blankInput() {
        assertThat(renderer.render(null)).isEmpty();
        assertThat(renderer.render("  ")).isEmpty();
    }

    @Test
    @DisplayName("plainText 去掉代码块、公式、图片与行首标记")
    void plainTextStripsMarkup() {
        String text = renderer.plainText("""
                # 标题

                ```java
                int a = 1;
                ```

                正文 $x_i$ 和 ![图](a.png) 以及 [链接](https://example.com)

                - 列表项
                """, 200);

        assertThat(text).isEqualTo("标题 正文 和 以及 链接 列表项");
    }
}
