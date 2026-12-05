package com.notesblog.repository;

import com.notesblog.domain.Note;
import com.notesblog.domain.NoteStatus;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

public interface NoteRepository extends JpaRepository<Note, Long>, JpaSpecificationExecutor<Note> {

    Optional<Note> findBySlug(String slug);

    /**
     * 公开列表 / RSS 用：按状态分页取整行。
     *
     * <p>这里没像 sitemap 那样做投影，是因为列表要 tags（多对多，投影拿不到），
     * 而 RSS 还要摘要兜底正文。线上已发布只有十几篇、正文合计 0.1 MB 量级，
     * 省这一下不值得把标签单独再查一遍；真到几百篇发布量再改。
     */
    Page<Note> findByStatus(NoteStatus status, Pageable pageable);

    /**
     * sitemap 只需要的三列：slug、更新时间、发布时间。
     *
     * <p>这里刻意不用 {@code findByStatus} 取实体：{@code content_md} 是 MEDIUMTEXT，
     * 681 篇平均几 KB，而 sitemap 一条记录只用得上 slug 和时间——
     * 为了三列把两三兆正文读进内存（还要拼成实体、级联查标签）纯属浪费。
     *
     * <p>接口投影而不是 {@code Object[]}：字段名写错在启动时就报，不用等到线上。
     */
    @Query("""
            select n.slug as slug, n.updatedAt as updatedAt, n.publishedAt as publishedAt
            from Note n where n.status = :status order by n.publishedAt desc
            """)
    List<PublishedRef> findPublishedRefs(@Param("status") NoteStatus status, Pageable pageable);

    /** {@link #findPublishedRefs} 的投影视图 */
    interface PublishedRef {
        String getSlug();

        LocalDateTime getUpdatedAt();

        LocalDateTime getPublishedAt();
    }

    boolean existsBySlug(String slug);

    /**
     * 反向链接候选查找：查找正文包含指定关键词（如 slug、标题或 wiki-link）的笔记。
     *
     * <p><b>为什么不用 ft_notes 那个 FULLTEXT 索引</b>：它是默认分词器建的，
     * {@code innodb_ft_min_token_size=3}，中文整段会被当成一个「词」存进去，
     * 线上实测 {@code MATCH(content_md) AGAINST('某个中文词')} 命中 0 条。
     * 而且这里要的语义是「正文里出现这段 slug 字样」——子串匹配，不是按词匹配，
     * 换成 MATCH 会漏掉 {@code [[slug]]} 这种连写。所以保留 LIKE，
     * 代价是整库正文扫一遍：已在 {@code RateLimitConfig.PUBLIC_BACKLINKS_PATH}
     * 按 IP 30/分钟限流，并把候选截到 30 条。
     */
    @Query("""
            select n from Note n
            where n.id <> :excludeId
              and (:status is null or n.status = :status)
              and (n.contentMd like concat('%', :term1, '%') or (:term2 is not null and n.contentMd like concat('%', :term2, '%')))
            order by n.updatedAt desc
            """)
    List<Note> findBacklinksCandidates(
            @Param("excludeId") Long excludeId,
            @Param("status") NoteStatus status,
            @Param("term1") String term1,
            @Param("term2") String term2,
            Pageable pageable);

    /**
     * 单行原子递增阅读量，避免长锁或整行实体写覆盖。
     *
     * <p>必须显式写 {@code updated_at = updated_at}：表定义是
     * {@code ON UPDATE CURRENT_TIMESTAMP}，只改 {@code view_count} 也会把
     * 「最后修改时间」改成这次浏览的时刻。那会同时污染文章页的「更新于」、
     * sitemap 的 lastmod 与预渲染页的 {@code article:modified_time}（后者一变，
     * 文章页的 ETag 就失效，304 永远命中不了）。MySQL 在 updated_at 被显式
     * 赋当前值时不会自动更新它，正好用来挡住这次连带写。
     */
    @Modifying
    @Query(value = "update notes set view_count = view_count + 1, updated_at = updated_at where id = :id",
            nativeQuery = true)
    void incrementViewCount(@Param("id") Long id);

    /**
     * 已发布文章中的「上一篇」（时间更新或 id 更大，按时间升序取第 1 个）。
     */
    @Query("""
            select n.title, n.slug from Note n
            where n.status = 'PUBLISHED'
              and (n.publishedAt > :publishedAt or (n.publishedAt = :publishedAt and n.id > :id))
            order by n.publishedAt asc, n.id asc
            """)
    List<Object[]> findPrevPublishedPost(
            @Param("publishedAt") LocalDateTime publishedAt,
            @Param("id") Long id,
            Pageable pageable);

    /**
     * 已发布文章中的「下一篇」（时间更早或 id 更小，按时间降序取第 1 个）。
     */
    @Query("""
            select n.title, n.slug from Note n
            where n.status = 'PUBLISHED'
              and (n.publishedAt < :publishedAt or (n.publishedAt = :publishedAt and n.id < :id))
            order by n.publishedAt desc, n.id desc
            """)
    List<Object[]> findNextPublishedPost(
            @Param("publishedAt") LocalDateTime publishedAt,
            @Param("id") Long id,
            Pageable pageable);

    /**
     * 按 sourcePath 分组计数，供前端左侧"库"导航用。
     *
     * <p>只按完整路径分组、把"取第一段"的折算放到 Java 里做：
     * 那个折算规则要和前端一致，写成 JPQL 会很难读也很难测。
     */
    @Query("select n.sourcePath, count(n) from Note n group by n.sourcePath")
    List<Object[]> countBySourcePath();

    /**
     * 按 (sourcePath, status) 分组计数，供目录树使用。
     *
     * <p>把状态也放进分组：左侧树要跟着「全部 / 已发布 / 草稿」变化，
     * 否则切到草稿后树上的数字还是全部篇数，点进去对不上。
     * 行数是「路径数 × 状态数」，几百篇的规模完全够用；
     * 比在 SQL 里写条件聚合（SUM(CASE WHEN ...)）更容易读，也更好测。
     */
    @Query("select n.sourcePath, n.status, count(n) from Note n group by n.sourcePath, n.status")
    List<Object[]> countBySourcePathAndStatus();

    /** 首页统计：某个状态下的篇数 */
    long countByStatus(NoteStatus status);

    /**
     * 已发布文章用到的标签数（去重）。
     *
     * <p>用 {@code join n.tags t} 而不是在 Java 里合并：
     * 标签是多对多，取回整批 Note 再算会把整库正文拉进内存。
     */
    @Query("select count(distinct t.id) from Note n join n.tags t where n.status = :status")
    long countDistinctTagsByStatus(@Param("status") NoteStatus status);

    /**
     * 某个状态下的标签及篇数，按篇数降序。
     *
     * <p>公开博客要展示「热门标签」让读者有入口可点：只给标签筛选却没有标签清单，
     * 读者得先猜有哪些标签。用 join + group by 聚合，不把整批笔记拉进内存。
     */
    @Query("""
            select t.name, count(distinct n)
            from Note n join n.tags t
            where n.status = :status and t.name is not null and t.name <> ''
            group by t.name
            order by count(distinct n) desc, t.name asc
            """)
    List<Object[]> countTagsByStatus(@Param("status") NoteStatus status);

    @Query("select max(n.publishedAt) from Note n where n.status = :status")
    LocalDateTime findLatestPublishedAt(@Param("status") NoteStatus status);

    /**
     * 已发布笔记的正文（供资产可见性计算）。
     *
     * <p>只为扫描图片引用，不需要实体映射；几百篇 × 平均几 KB，一次全取没有压力。
     */
    @Query("select n.contentMd from Note n where n.status = :status")
    List<String> findContentMdByStatus(@Param("status") NoteStatus status);

    /**
     * 取出「标签 → 笔记路径」的全部对应关系，供左栏「按分类浏览」统计用。
     *
     * <p>只回两列（标签名 + sourcePath），1575 行左右，很小。
     * **不在 SQL 里按库分组**：库名是「sourcePath 第一段」，那条折算规则在
     * {@link com.notesblog.service.NoteCatalogService#libraryOf} 里，SQL 里再写一遍必然跑偏。
     *
     * @param status 限定状态，null 为不限
     */
    @Query("select t.name, n.sourcePath from Note n join n.tags t where (:status is null or n.status = :status)")
    List<Object[]> findTagPaths(@Param("status") NoteStatus status);

    /**
     * 「摘要或标签缺失」的笔记 id，供批量补元数据分页取用。
     *
     * <p>只回 id 不回实体：实体里的 {@code tags} 是懒加载集合，在事务外碰它会
     * 抛 LazyInitializationException，而批量补元数据刻意**不**开长事务
     * （每篇要等模型两三秒，一个事务里串 10 次网络调用会长时间持有行锁）。
     *
     * <p>正文为空的笔记直接排除：模型对着空正文只能编，白烧额度。
     */
    @Query("""
            select n.id from Note n
            where n.contentMd is not null and n.contentMd <> ''
              and ((n.summary is null or n.summary = '') or n.tags is empty)
            order by n.id asc
            """)
    List<Long> findMissingMetaIds(Pageable pageable);

    /**
     * 批量取「这篇还缺什么」的状态，一行一篇。
     *
     * <p>{@code size(n.tags)} 会翻成子查询，不触发懒加载；返回列依次是
     * id、标题、摘要是否空白、标签个数。用它来判断"要不要花额度"，
     * 判断与写库分处两个事务，避免长事务。
     */
    @Query("""
            select n.id, n.title,
                   case when (n.summary is null or n.summary = '') then true else false end,
                   size(n.tags)
            from Note n where n.id in :ids
            """)
    List<Object[]> findMetaState(@Param("ids") List<Long> ids);

    /**
     * 全库仍缺摘要或标签的篇数。
     *
     * <p>批量补元数据时每轮回一个数，前端据此判断「是不是真的在收敛」——
     * 模型偶尔返回没摘要的 JSON，那篇会一直缺、一直被选中，没有这个数就会无限重试烧额度。
     */
    @Query("""
            select count(n) from Note n
            where n.contentMd is not null and n.contentMd <> ''
              and ((n.summary is null or n.summary = '') or n.tags is empty)
            """)
    long countMissingMeta();

    /**
     * 「有正文但一个分片都没有」的笔记 id，供补建索引用。
     *
     * <p>一次查出而不是遍历全部笔记逐条 {@code existsByNoteId}：整库缺分片时（从备份恢复后
     * 就是这种状态）那是 680 次往返，光判断就要十几秒，而线程池队列只有 20 个槽位——
     * 结果每轮只能排几篇，补完 680 篇要半小时。
     */
    @Query("""
            select n.id from Note n
            where n.contentMd is not null and n.contentMd <> ''
              and not exists (select c.id from NoteChunk c where c.noteId = n.id)
            order by n.id asc
            """)
    List<Long> findMissingChunkNoteIds(Pageable pageable);

    /** 全库仍缺分片的篇数，供补建索引用它判断「还要不要再点一次」。 */
    @Query("""
            select count(n) from Note n
            where n.contentMd is not null and n.contentMd <> ''
              and not exists (select c.id from NoteChunk c where c.noteId = n.id)
            """)
    long countMissingChunks();
}
