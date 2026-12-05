package com.notesblog.controller;

import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.notesblog.common.NotFoundException;
import com.notesblog.dto.NoteDetailDto;
import com.notesblog.dto.NoteSummaryDto;
import com.notesblog.service.AuthService;
import com.notesblog.service.JwtService;
import com.notesblog.service.MarkdownRenderer;
import com.notesblog.service.PublicBlogService;
import com.notesblog.service.SeoPageRenderer;
import com.notesblog.service.TokenVersionService;
import com.notesblog.config.SiteUrls;
import java.time.LocalDateTime;
import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

/** 爬虫预渲染页面的契约：canonical 用站点配置、正文渲染、404 必须是 HTML。 */
@WebMvcTest(controllers = SeoRenderController.class)
@AutoConfigureMockMvc(addFilters = false)
@Import({SeoPageRenderer.class, MarkdownRenderer.class, SiteUrls.class})
@TestPropertySource(properties = {
        "site.base-url=https://notes.example.com",
        "site.title=一隅笔记",
        "site.description=测试站点描述"
})
class SeoRenderControllerTest {

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private PublicBlogService publicBlogService;
    @MockitoBean
    private JwtService jwtService;
    @MockitoBean
    private TokenVersionService tokenVersionService;
    @MockitoBean
    private AuthService authService;

    private static NoteDetailDto detail(String slug) {
        LocalDateTime published = LocalDateTime.of(2025, 12, 4, 20, 9);
        return new NoteDetailDto(
                10L,
                "测试标题",
                slug,
                "这是摘要",
                "## 二级标题\n\n正文 [[另一篇|别名]] 和公式 $x_i$\n\n<script>alert(1)</script>",
                "PUBLISHED",
                "/vault/secret.md",
                published,
                false,
                published.minusDays(1),
                published,
                List.of("算法", "并发"),
                0,
                new NoteDetailDto.AdjacentPost("上一篇", "prev-post"),
                new NoteDetailDto.AdjacentPost("下一篇", "next-post"));
    }

    private static NoteSummaryDto summary() {
        return new NoteSummaryDto(
                1L,
                "文章一",
                "post-1",
                "摘要一",
                "PUBLISHED",
                null,
                LocalDateTime.of(2025, 12, 4, 10, 0),
                false,
                LocalDateTime.of(2025, 12, 4, 10, 0),
                List.of("算法"),
                0,
                null);
    }

    @Test
    @DisplayName("文章页：Markdown 变 HTML，canonical 固定为站点地址，且不泄露 sourcePath")
    void rendersArticleHtml() throws Exception {
        when(publicBlogService.post("post-10")).thenReturn(detail("post-10"));

        mockMvc.perform(get("/api/seo/blog/post-10"))
                .andExpect(status().isOk())
                .andExpect(content().contentTypeCompatibleWith("text/html"))
                .andExpect(content().string(containsString("<h2>二级标题</h2>")))
                .andExpect(content().string(containsString("https://notes.example.com/blog/post-10")))
                .andExpect(content().string(containsString("article:published_time")))
                .andExpect(content().string(containsString("og:image")))
                .andExpect(content().string(containsString("summary_large_image")))
                .andExpect(content().string(containsString("itemscope")))
                .andExpect(content().string(containsString("rel=\"prev\"")))
                .andExpect(content().string(containsString("rel=\"next\"")))
                .andExpect(content().string(not(containsString("secret.md"))))
                .andExpect(content().string(not(containsString("<script>alert"))))
                // Cache-Control 由 PublicCacheFilter 设置（见 PublicCacheFilterTest），
                // 控制器只负责 Vary；两边都写会发出两个同名头
                .andExpect(header().doesNotExist("Cache-Control"))
                .andExpect(header().string("Vary", "User-Agent"));
    }

    @Test
    @DisplayName("wiki 链接与公式：链接用 UTF-8 编码，公式保留原文")
    void rendersWikiLinksAndMath() throws Exception {
        when(publicBlogService.post("post-10")).thenReturn(detail("post-10"));

        mockMvc.perform(get("/api/seo/blog/post-10"))
                .andExpect(status().isOk())
                .andExpect(content().string(containsString("/blog?keyword=%E5%8F%A6%E4%B8%80%E7%AF%87")))
                .andExpect(content().string(containsString("<code class=\"math\">$x_i$</code>")));
    }

    @Test
    @DisplayName("未知或草稿 slug：404 是 HTML 且 noindex，不能是 JSON")
    void unknownSlugReturnsHtml404() throws Exception {
        when(publicBlogService.post("missing")).thenThrow(new NotFoundException("文章不存在"));

        mockMvc.perform(get("/api/seo/blog/missing"))
                .andExpect(status().isNotFound())
                .andExpect(content().contentTypeCompatibleWith("text/html"))
                .andExpect(content().string(containsString("noindex")))
                .andExpect(content().string(containsString("页面不存在")))
                .andExpect(content().string(not(containsString("rel=\"canonical\""))))
                .andExpect(content().string(not(containsString("\"code\":404"))));
    }

    @Test
    @DisplayName("列表分页：有 rel=next、页码，canonical 指向普通列表")
    void rendersListPagination() throws Exception {
        when(publicBlogService.posts(isNull(), isNull(), eq("recent"), eq(0), anyInt()))
                .thenReturn(new PageImpl<>(List.of(summary()), PageRequest.of(0, 20), 45));

        mockMvc.perform(get("/api/seo/blog"))
                .andExpect(status().isOk())
                .andExpect(content().string(containsString("文章一")))
                .andExpect(content().string(containsString("rel=\"next\"")))
                .andExpect(content().string(containsString("第 1 / 3 页")))
                .andExpect(content().string(containsString("https://notes.example.com/blog")))
                .andExpect(content().string(containsString("index, follow")));
    }

    @Test
    @DisplayName("标签翻页：canonical 保留 tag 与 page，翻页链接也保留 tag")
    void tagPageKeepsQuery() throws Exception {
        when(publicBlogService.posts(eq("算法"), isNull(), eq("recent"), eq(1), anyInt()))
                .thenReturn(new PageImpl<>(List.of(summary()), PageRequest.of(1, 20), 45));

        mockMvc.perform(get("/api/seo/blog").param("tag", "算法").param("page", "1"))
                .andExpect(status().isOk())
                .andExpect(content().string(containsString("tag=%E7%AE%97%E6%B3%95&amp;page=1")))
                .andExpect(content().string(containsString("rel=\"prev\"")))
                .andExpect(content().string(containsString("rel=\"next\"")));
    }

    @Test
    @DisplayName("关键词搜索页：noindex,follow，canonical 收敛到 /blog")
    void keywordPageIsNoindex() throws Exception {
        when(publicBlogService.posts(isNull(), eq("并发"), eq("recent"), eq(0), anyInt()))
                .thenReturn(new PageImpl<>(List.of(summary()), PageRequest.of(0, 20), 1));

        mockMvc.perform(get("/api/seo/blog").param("keyword", "并发"))
                .andExpect(status().isOk())
                .andExpect(content().string(containsString("noindex, follow")))
                .andExpect(content().string(not(containsString("rel=\"next\""))));
    }

    @Test
    @DisplayName("页码越界返回 404 而不是空列表软 404")
    void outOfRangePageIs404() throws Exception {
        when(publicBlogService.posts(isNull(), isNull(), eq("recent"), eq(99), anyInt()))
                .thenReturn(new PageImpl<>(List.of(), PageRequest.of(99, 20), 60));

        mockMvc.perform(get("/api/seo/blog").param("page", "99"))
                .andExpect(status().isNotFound())
                .andExpect(content().string(containsString("noindex")));
    }

    @Test
    @DisplayName("首页：站点标题、描述、最新文章与 RSS")
    void rendersHome() throws Exception {
        when(publicBlogService.posts(isNull(), isNull(), eq("recent"), eq(0), eq(5)))
                .thenReturn(new PageImpl<>(List.of(summary()), PageRequest.of(0, 5), 1));

        mockMvc.perform(get("/api/seo/"))
                .andExpect(status().isOk())
                .andExpect(content().string(containsString("一隅笔记")))
                .andExpect(content().string(containsString("测试站点描述")))
                .andExpect(content().string(containsString("文章一")))
                .andExpect(content().string(containsString("https://notes.example.com/rss.xml")));
    }

    @Test
    @DisplayName("无尾斜杠的 /api/seo 同样可用")
    void homeWithoutTrailingSlash() throws Exception {
        when(publicBlogService.posts(isNull(), isNull(), eq("recent"), eq(0), eq(5)))
                .thenReturn(new PageImpl<>(List.of(), PageRequest.of(0, 5), 0));

        mockMvc.perform(get("/api/seo")).andExpect(status().isOk());
    }
}
