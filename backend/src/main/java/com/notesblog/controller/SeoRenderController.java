package com.notesblog.controller;

import com.notesblog.common.NotFoundException;
import com.notesblog.dto.NoteSummaryDto;
import com.notesblog.service.PublicBlogService;
import com.notesblog.service.SeoPageRenderer;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.Page;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * 爬虫预渲染入口（动态渲染）。
 *
 * <p>Caddy 只对爬虫 UA 的 {@code /}、{@code /blog}、{@code /blog/*} 内部改写到这里；
 * 普通访客仍然拿到 nginx 的 SPA 空壳。这里直接复用 {@link PublicBlogService} 的
 * 公开读模型，每次请求实时查库——发布或编辑后，爬虫下一次抓取就是新内容。
 *
 * <p>只输出 README 里约定的公开字段；{@code sourcePath}、{@code status}、
 * {@code viewCount} 等内部信息不进入 HTML。草稿或不存在的 slug 返回 HTML 404，
 * 不能落到全局异常处理器变成 JSON。
 */
@RestController
@RequestMapping("/api/seo")
@RequiredArgsConstructor
@Transactional(readOnly = true)
public class SeoRenderController {

    private static final int HOME_LATEST_COUNT = 5;
    /** 防止爬虫用超大 page 把 OFFSET 打到数据库上。 */
    private static final int MAX_PAGE = 1000;

    private final PublicBlogService publicBlogService;
    private final SeoPageRenderer seoPageRenderer;

    @GetMapping(value = {"", "/"}, produces = "text/html;charset=UTF-8")
    public ResponseEntity<String> home() {
        Page<NoteSummaryDto> latest =
                publicBlogService.posts(null, null, "recent", 0, HOME_LATEST_COUNT);
        return html(HttpStatus.OK, seoPageRenderer.home(latest.getContent()));
    }

    @GetMapping(value = {"/blog", "/blog/"}, produces = "text/html;charset=UTF-8")
    public ResponseEntity<String> blogIndex(
            @RequestParam(required = false) String tag,
            @RequestParam(required = false) String keyword,
            @RequestParam(defaultValue = "recent") String sort,
            @RequestParam(defaultValue = "0") int page) {
        int normalized = Math.max(page, 0);
        if (normalized > MAX_PAGE) {
            return notFound();
        }
        Page<NoteSummaryDto> posts =
                publicBlogService.posts(tag, keyword, sort, normalized, SeoPageRenderer.PAGE_SIZE);
        // 页码越界返回 404，避免「200 + 空列表」被当成可收录的软 404
        if (normalized > 0 && normalized >= posts.getTotalPages()) {
            return notFound();
        }
        SeoPageRenderer.BlogQuery query =
                new SeoPageRenderer.BlogQuery(tag, keyword, sort, normalized);
        return html(HttpStatus.OK, seoPageRenderer.blogIndex(posts, query));
    }

    @GetMapping(value = "/blog/{slug}", produces = "text/html;charset=UTF-8")
    public ResponseEntity<String> article(@PathVariable String slug) {
        return html(HttpStatus.OK, seoPageRenderer.article(publicBlogService.post(slug)));
    }

    /** 控制器内处理，优先于全局 JSON 异常处理器：爬虫必须拿到 HTML 404。 */
    @ExceptionHandler(NotFoundException.class)
    public ResponseEntity<String> handleNotFound(NotFoundException exception) {
        return notFound();
    }

    private ResponseEntity<String> notFound() {
        return html(HttpStatus.NOT_FOUND, seoPageRenderer.notFound());
    }

    private static ResponseEntity<String> html(HttpStatus status, String body) {
        // Cache-Control 由 PublicCacheFilter 统一设置（GET/HEAD 一律 no-cache）。
        // 这里再写一次会在响应里出现两个同名头；给爬虫的 404 同样走过滤器，不会漏。
        return ResponseEntity.status(status)
                .contentType(MediaType.parseMediaType("text/html;charset=UTF-8"))
                // 同一个公开 URL 会按 UA 返回 SPA 或预渲染页，代理/缓存必须区分
                .header(HttpHeaders.VARY, HttpHeaders.USER_AGENT)
                .body(body);
    }
}
