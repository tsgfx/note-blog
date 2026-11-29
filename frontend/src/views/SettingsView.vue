<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { changePassword, logout } from '../api/auth'
import {
  generateMetaBatch,
  reindexMissingNotes,
  getSearchInsights,
  getInboxConfig,
  type SearchInsights,
  type InboxConfig,
} from '../api/notes'
import {
  getBackupStatus,
  getHealth,
  getIntegrityReport,
  type BackupStatus,
  type HealthReport,
  type IntegrityReport,
} from '../api/system'
import { notify } from '../lib/feedback'

const router = useRouter()
const currentPassword = ref('')
const newPassword = ref('')
const confirmPassword = ref('')
const submitting = ref(false)
const error = ref('')

const backup = ref<BackupStatus | null>(null)
const backupLoading = ref(true)
const backupError = ref('')
const health = ref<HealthReport | null>(null)
const integrity = ref<IntegrityReport | null>(null)
const integrityLoading = ref(true)
const integrityError = ref('')

/** 依赖的中文名与「坏了会怎样」，比裸的 db / embedding 有用 */
const COMPONENTS: { key: string; label: string; impact: string }[] = [
  { key: 'db', label: '数据库', impact: '读写全部失败' },
  { key: 'embedding', label: '向量模型', impact: '问答与语义检索不可用，浏览编辑不受影响' },
]

/**
 * 备份状态、健康与知识库体检一起拉。
 */
async function loadStatus() {
  backupLoading.value = true
  integrityLoading.value = true
  backupError.value = ''
  integrityError.value = ''
  const [backupResult, healthResult, integrityResult] = await Promise.allSettled([
    getBackupStatus(),
    getHealth(),
    getIntegrityReport(),
  ])

  if (backupResult.status === 'fulfilled') {
    backup.value = backupResult.value
  } else {
    backup.value = null
    backupError.value = backupResult.reason instanceof Error ? backupResult.reason.message : String(backupResult.reason)
  }
  health.value = healthResult.status === 'fulfilled' ? healthResult.value : null

  if (integrityResult.status === 'fulfilled') {
    integrity.value = integrityResult.value
  } else {
    integrity.value = null
    integrityError.value =
      integrityResult.reason instanceof Error ? integrityResult.reason.message : String(integrityResult.reason)
  }
  backupLoading.value = false
  integrityLoading.value = false
}

const searchInsights = ref<SearchInsights | null>(null)
const searchInsightsLoading = ref(true)
const inboxConfig = ref<InboxConfig | null>(null)
const showToken = ref(false)

async function loadInsightsAndInbox() {
  searchInsightsLoading.value = true
  try {
    const [insightsRes, inboxRes] = await Promise.allSettled([getSearchInsights(30, 15), getInboxConfig()])
    if (insightsRes.status === 'fulfilled') {
      searchInsights.value = insightsRes.value
    }
    if (inboxRes.status === 'fulfilled') {
      inboxConfig.value = inboxRes.value
    }
  } finally {
    searchInsightsLoading.value = false
  }
}

async function copyText(text: string, label: string) {
  try {
    await navigator.clipboard.writeText(text)
    notify(`${label}已复制到剪贴板`, 'success')
  } catch {
    notify('复制失败，请手动选取', 'error')
  }
}

onMounted(() => {
  loadStatus()
  loadInsightsAndInbox()
})

/** 相对时间：备份状态看的是「多久以前」，精确到秒没有意义 */
function relative(iso?: string): string {
  if (!iso) return '从未'
  const then = new Date(iso).getTime()
  if (Number.isNaN(then)) return '未知'
  const minutes = Math.floor((Date.now() - then) / 60000)
  if (minutes < 1) return '刚刚'
  if (minutes < 60) return `${minutes} 分钟前`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} 小时前`
  return `${Math.floor(hours / 24)} 天前`
}

function absolute(iso?: string): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function size(bytes: number): string {
  if (!bytes) return '—'
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

// ── 维护：批量补元数据 / 补建索引 ──────────────────────────

const metaRunning = ref(false)
const metaStop = ref(false)
const metaProgress = ref('')
const reindexRunning = ref(false)
const reindexProgress = ref('')

/** 单批后端最多 10 篇；这里传 10 让循环次数最少 */
const META_BATCH = 10
/** 循环上限：按每批 10 篇算，够覆盖 400 篇的全缺口，同时防住死循环 */
const META_MAX_ROUNDS = 40

/**
 * 循环补全，直到全库没有缺口。
 *
 * <p>两个必须的保险：一是 {@code remaining} 没往下走就停——模型偶尔返回缺 summary
 * 的 JSON，那篇会一直缺、一直排在最前，不判收敛就会无限重试白烧额度；
 * 二是允许中途停止，否则一次点下去就是十几分钟关不掉的操作。
 */
async function fillMeta() {
  if (metaRunning.value) return
  metaRunning.value = true
  metaStop.value = false
  metaProgress.value = '正在检查缺口…'
  let total = 0
  let lastRemaining = Number.POSITIVE_INFINITY
  try {
    for (let round = 0; round < META_MAX_ROUNDS; round++) {
      if (metaStop.value) break
      const report = await generateMetaBatch({ limit: META_BATCH })
      total += report.generated
      metaProgress.value = `已补 ${total} 篇 · 剩余 ${report.remaining} 篇`

      if (report.remaining === 0) break
      if (report.remaining >= lastRemaining) {
        notify(`剩余 ${report.remaining} 篇没有减少，已停在原地。多为模型返回内容缺字段，稍后可重试`, 'error')
        break
      }
      if (report.generated === 0 && report.failed > 0) {
        notify(`连续失败：${report.failures[0]?.reason ?? '模型暂时不可用'}`, 'error')
        break
      }
      lastRemaining = report.remaining
    }
    if (total > 0) notify(`已补全 ${total} 篇的摘要与标签`, 'success')
    else if (!metaProgress.value.includes('失败')) notify('没有需要补全的笔记')
  } catch (e) {
    notify(e instanceof Error ? e.message : String(e), 'error')
  } finally {
    metaRunning.value = false
    metaStop.value = false
  }
}

async function reindex() {
  if (reindexRunning.value) return
  reindexRunning.value = true
  reindexProgress.value = '正在排队…'
  let total = 0
  try {
    // 线程池队列只有 20 个槽位，整库缺分片（比如刚恢复过备份）必须反复调用。
    // 用 remaining 判断收敛，别让用户自己数点了多少次。
    for (let round = 0; round < 60; round++) {
      const report = await reindexMissingNotes()
      total += report.queued
      reindexProgress.value = `已排队 ${total} 篇 · 仍缺 ${report.remaining} 篇`
      if (report.remaining === 0) break
      // 队列已满、一篇也排不进：等一会儿再试，避免空转打请求
      if (report.queued === 0) await new Promise((resolve) => setTimeout(resolve, 1500))
    }
    notify(
      total > 0 ? `已为 ${total} 篇笔记排队重建索引，后台慢慢跑` : '没有需要补建索引的笔记',
      total > 0 ? 'success' : undefined,
    )
  } catch (e) {
    notify(e instanceof Error ? e.message : String(e), 'error')
  } finally {
    reindexRunning.value = false
  }
}

/**
 * 三条规则实时判定。
 * 只在校验失败后弹一行错误的话，用户得试三次才知道差在哪；
 * 这里每敲一个字就把还差什么显示出来。
 */
const rules = computed(() => [
  { label: '至少 8 位', ok: newPassword.value.length >= 8, touched: newPassword.value.length > 0 },
  {
    label: '不超过 72 字节',
    ok: new TextEncoder().encode(newPassword.value).length <= 72,
    touched: newPassword.value.length > 0,
  },
  {
    label: '与当前密码不同',
    ok: newPassword.value.length > 0 && newPassword.value !== currentPassword.value,
    touched: newPassword.value.length > 0 && currentPassword.value.length > 0,
  },
  {
    label: '两次输入一致',
    ok: confirmPassword.value.length > 0 && confirmPassword.value === newPassword.value,
    touched: confirmPassword.value.length > 0,
  },
])

const allRulesOk = computed(() => rules.value.every((rule) => rule.ok))

/** 前端预校验只是提前反馈，服务端仍会完整校验一遍 */
function validate(): string {
  if (!currentPassword.value) return '请输入当前密码'
  if (newPassword.value.length < 8) return '新密码至少 8 位'
  if (new TextEncoder().encode(newPassword.value).length > 72) return '新密码超过 72 字节，请缩短'
  if (newPassword.value === currentPassword.value) return '新密码不能与当前密码相同'
  if (confirmPassword.value !== newPassword.value) return '两次输入的新密码不一致'
  return ''
}

async function submit() {
  error.value = validate()
  if (error.value) return
  submitting.value = true
  try {
    await changePassword(currentPassword.value, newPassword.value)
    // 服务端已吊销全部旧令牌，本地也必须清掉，否则下一次请求会 401
    logout()
    notify('密码已修改，请用新密码重新登录', 'success')
    router.replace({ name: 'login', query: { reason: 'password-changed' } })
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <section class="page console settings">
    <header class="page-head">
      <div>
        <h1 class="page-title">账号设置</h1>
        <p class="page-note">修改后，所有已登录的设备都会立即失效，需要用新密码重新登录。</p>
      </div>
    </header>

    <form class="settings-form" @submit.prevent="submit">
      <div class="field-block">
        <label class="field-label" for="current-password">当前密码</label>
        <input
          id="current-password"
          v-model="currentPassword"
          class="field"
          type="password"
          autocomplete="current-password"
          autofocus
        />
      </div>

      <div class="field-block">
        <label class="field-label" for="new-password">新密码</label>
        <input id="new-password" v-model="newPassword" class="field" type="password" autocomplete="new-password" />
      </div>

      <div class="field-block">
        <label class="field-label" for="confirm-password">确认新密码</label>
        <input
          id="confirm-password"
          v-model="confirmPassword"
          class="field"
          type="password"
          autocomplete="new-password"
        />
      </div>

      <ul class="rules">
        <li v-for="rule in rules" :key="rule.label" class="rule" :class="{ 'is-ok': rule.ok, 'is-off': !rule.touched }">
          <span class="rule-dot" aria-hidden="true" />
          {{ rule.label }}
        </li>
      </ul>

      <p v-if="error" class="error-text field-gap">{{ error }}</p>

      <button class="btn btn-primary settings-submit" type="submit" :disabled="submitting || !allRulesOk">
        {{ submitting ? '修改中' : '修改密码' }}
      </button>
    </form>

    <section class="backup" aria-labelledby="health-title">
      <header class="backup-head">
        <h2 id="health-title" class="backup-title">运行状态</h2>
      </header>

      <p v-if="!health" class="muted">读不到健康状态。</p>
      <ul v-else class="health-list">
        <li v-for="item in COMPONENTS" :key="item.key" class="health-row">
          <span class="health-dot" :class="{ 'is-bad': !health.components[item.key] }" aria-hidden="true" />
          <span class="health-name">{{ item.label }}</span>
          <span class="health-state" :class="{ 'is-bad': !health.components[item.key] }">
            {{ health.components[item.key] ? '正常' : '不可用' }}
          </span>
          <span v-if="!health.components[item.key]" class="health-impact">{{ item.impact }}</span>
        </li>
      </ul>
      <p v-if="health && health.status === 'degraded'" class="notice notice-warn">
        有依赖不可用。后端进程本身是好的，但这些功能会失败——不需要重启后端，去查对应容器。
      </p>
      <p v-if="health" class="muted health-version">
        版本 <code>{{ health.version || '未知' }}</code> · 检查于 {{ health.time.slice(11, 19) }}
      </p>
    </section>

    <section class="backup" aria-labelledby="backup-title">
      <header class="backup-head">
        <h2 id="backup-title" class="backup-title">备份</h2>
        <button class="btn btn-text btn-sm" type="button" :disabled="backupLoading" @click="loadStatus">
          {{ backupLoading ? '检查中' : '重新检查' }}
        </button>
      </header>

      <p v-if="backupError" class="error-text">{{ backupError }}</p>
      <p v-else-if="backupLoading" class="muted">正在检查备份状态…</p>

      <template v-else-if="backup">
        <p v-if="!backup.available" class="notice notice-warn">
          没有读到备份目录 <code>{{ backup.dir }}</code
          >。容器里它是 <code>./backups</code> 的只读挂载： 确认目录存在，并重建过 backend 容器。
        </p>

        <template v-else>
          <p class="backup-line">
            最近成功备份：<strong>{{ relative(backup.lastSuccessAt) }}</strong>
            <span v-if="backup.lastSuccessAt" class="backup-dim">
              （{{ absolute(backup.lastSuccessAt) }} · 数据库 {{ size(backup.lastSuccessSize) }}）
            </span>
            <span class="backup-dim">· 现存 {{ backup.copies }} 份 · 保留 14 份</span>
          </p>

          <p v-if="backup.stale" class="notice notice-warn">
            已超过 48 小时没有成功备份。检查定时任务是否在跑：<code>launchctl list | grep notesblog</code>， 日志在
            <code>~/Library/Logs/notesblog-backup.log</code>。
          </p>

          <p v-if="backup.lastErrorMessage" class="notice notice-error">
            上次备份失败（{{ relative(backup.lastErrorAt) }}）：{{ backup.lastErrorMessage }}
          </p>

          <p v-if="!backup.stale && !backup.lastErrorMessage" class="notice notice-ok">备份正常。</p>
        </template>
      </template>
    </section>

    <section class="backup" aria-labelledby="integrity-title">
      <header class="backup-head">
        <h2 id="integrity-title" class="backup-title">资产与内容体检</h2>
        <button class="btn btn-text btn-sm" type="button" :disabled="integrityLoading" @click="loadStatus">
          {{ integrityLoading ? '体检中' : '重新体检' }}
        </button>
      </header>

      <p v-if="integrityError" class="error-text">{{ integrityError }}</p>
      <p v-else-if="integrityLoading" class="muted">正在检查资产完整性与死链…</p>
      <template v-else-if="integrity">
        <p class="backup-line">
          知识库概况：共 <strong>{{ integrity.totalNotes }}</strong> 篇（公开
          <strong>{{ integrity.publishedNotes }}</strong> 篇 · 草稿 {{ integrity.draftNotes }} 篇）
        </p>

        <div v-if="integrity.brokenAssets.length > 0" class="notice notice-error integrity-box">
          <p class="integrity-alert-title">
            发现
            <strong>{{ integrity.brokenAssets.length }}</strong> 处本地图片死链（已发布文章中引用的图片文件已丢失）：
          </p>
          <ul class="integrity-list">
            <li v-for="item in integrity.brokenAssets" :key="item.noteId + item.assetPath" class="integrity-item">
              <router-link
                :to="{ name: 'editor', params: { slug: item.noteId } }"
                class="integrity-note-title"
                target="_blank"
              >
                {{ item.noteTitle }} ↗
              </router-link>
              <code class="integrity-path">{{ item.assetPath }}</code>
            </li>
          </ul>
        </div>

        <p v-if="integrity.missingChunksNotes > 0" class="notice notice-warn">
          有
          <strong>{{ integrity.missingChunksNotes }}</strong>
          篇笔记缺失向量分片（语义问答与关联推荐无法索引）。可在下方维护区一键补建。
        </p>

        <p v-if="integrity.emptyNotes > 0" class="notice notice-warn">
          发现 <strong>{{ integrity.emptyNotes }}</strong> 篇正文为空的空白笔记。
        </p>

        <p
          v-if="integrity.brokenAssets.length === 0 && integrity.missingChunksNotes === 0 && integrity.emptyNotes === 0"
          class="notice notice-ok"
        >
          全库资产完好：无本地图片死链，向量索引与正文结构健康。
        </p>
      </template>
    </section>

    <section class="backup" aria-labelledby="maintenance-title">
      <header class="backup-head">
        <h2 id="maintenance-title" class="backup-title">维护</h2>
        <button v-if="metaRunning" class="btn btn-text btn-sm" type="button" @click="metaStop = true">停止</button>
      </header>

      <p class="muted">
        补齐历史笔记缺失的摘要与标签。每批 10 篇、逐篇调用模型，期间不要关闭页面；可随时停止，已完成的不会回退。
      </p>
      <p v-if="metaProgress" class="maint-progress">{{ metaProgress }}</p>
      <button class="btn btn-ghost btn-sm" type="button" :disabled="metaRunning" @click="fillMeta">
        {{ metaRunning ? '正在补全…' : '补全缺失的摘要与标签' }}
      </button>

      <p class="muted maint-gap">
        补建语义索引：嵌入服务曾失败过的笔记会留下「有正文但没有向量块」的状态，列表里看不出异常，问答却永远搜不到。
      </p>
      <p v-if="reindexProgress" class="maint-progress">{{ reindexProgress }}</p>
      <button class="btn btn-ghost btn-sm" type="button" :disabled="reindexRunning" @click="reindex">
        {{ reindexRunning ? '排队中…' : '补建缺失索引' }}
      </button>
    </section>

    <!-- 读者搜索洞察 · 选题雷达 -->
    <section class="backup" aria-labelledby="insights-title">
      <header class="backup-head">
        <h2 id="insights-title" class="backup-title">
          <span class="sparkle" aria-hidden="true">✦</span> 读者搜索洞察 · 选题雷达
        </h2>
        <button
          class="btn btn-text btn-sm"
          type="button"
          :disabled="searchInsightsLoading"
          @click="loadInsightsAndInbox"
        >
          {{ searchInsightsLoading ? '刷新中' : '刷新' }}
        </button>
      </header>

      <p class="muted">统计近 30 天读者的搜索行为。重点关注「搜了但没搜到」的词，它们是下一篇博客的最佳选题来源。</p>

      <div v-if="searchInsights" class="insights-summary-grid">
        <div class="insight-tile">
          <span class="insight-label">30天检索量</span>
          <span class="insight-val">{{ searchInsights.totalSearches }} <small>次</small></span>
        </div>
        <div class="insight-tile">
          <span class="insight-label">零结果未命中</span>
          <span class="insight-val">{{ searchInsights.zeroHitSearches }} <small>次</small></span>
        </div>
        <div class="insight-tile">
          <span class="insight-label">未命中率</span>
          <span class="insight-val">{{ searchInsights.zeroHitRate }}%</span>
        </div>
      </div>

      <div v-if="searchInsights && searchInsights.topZeroHits.length" class="insights-block">
        <h3 class="insights-subhead">💡 读者在搜但库里没有的词（高频未满足需求）</h3>
        <ul class="insights-list">
          <li v-for="item in searchInsights.topZeroHits" :key="item.query" class="insights-row">
            <span class="insights-query-tag">{{ item.query }}</span>
            <span class="insights-query-count">{{ item.count }} 次未命中</span>
            <span class="insights-query-time">最近检索于 {{ relative(item.lastSearchedAt) }}</span>
          </li>
        </ul>
      </div>
      <p v-else-if="searchInsights" class="muted maint-gap">暂无零结果搜索记录，读者的检索需求均已得到有效匹配。</p>

      <div v-if="searchInsights && searchInsights.topQueries.length" class="insights-block">
        <h3 class="insights-subhead">🔥 读者最关心的热门技术检索</h3>
        <ul class="insights-list">
          <li v-for="item in searchInsights.topQueries" :key="item.query" class="insights-row">
            <span class="insights-query-tag popular">{{ item.query }}</span>
            <span class="insights-query-count">{{ item.count }} 次搜索</span>
            <span class="insights-query-time">平均命中 {{ item.avgHits }} 篇笔记</span>
          </li>
        </ul>
      </div>
    </section>

    <!-- 开放快捷捕捉与剪藏 API -->
    <section class="backup" aria-labelledby="inbox-api-title">
      <header class="backup-head">
        <h2 id="inbox-api-title" class="backup-title">
          <span class="lightning-icon" aria-hidden="true">⚡</span> 快捷捕捉与外部剪藏 API
        </h2>
      </header>

      <p class="muted">
        支持通过 iOS 快捷指令（Shortcuts）、Raycast 扩展、Alfred 脚本或外部自动化工具随时向博客草稿库写入灵感。
      </p>

      <div v-if="inboxConfig && inboxConfig.configured === false" class="inbox-config-box">
        <p class="muted">
          外部剪藏入口当前<strong>未启用</strong>：服务端没有配置 <code>INBOX_TOKEN</code>。 在
          <code>/opt/note-blog/.env</code> 里写入一行 <code>INBOX_TOKEN=一串足够长的随机字符</code>
          并重启 backend 后，这里才会显示可用的 Token 与 cURL 示例。
        </p>
        <p class="muted">
          未配置期间只有登录后的编辑器能写入，抓取接口一律返回 401； 以前那种「没配置就从 JWT 密钥派生一个默认
          token」的行为已经取消， 因为派生值泄漏等于泄漏签名密钥的一半。
        </p>
      </div>

      <div v-else-if="inboxConfig" class="inbox-config-box">
        <div class="field-block">
          <label class="field-label">接口地址 (Webhook URL)</label>
          <div class="copy-input-row">
            <input class="field field-code" type="text" readonly :value="inboxConfig.endpointUrl" />
            <button class="btn btn-ghost btn-sm" type="button" @click="copyText(inboxConfig.endpointUrl, '接口地址')">
              复制
            </button>
          </div>
        </div>

        <div class="field-block">
          <label class="field-label">授权 Token (X-Inbox-Token)</label>
          <div class="copy-input-row">
            <input
              class="field field-code"
              :type="showToken ? 'text' : 'password'"
              readonly
              :value="inboxConfig.token"
            />
            <button class="btn btn-ghost btn-sm" type="button" @click="showToken = !showToken">
              {{ showToken ? '隐藏' : '显示' }}
            </button>
            <button class="btn btn-ghost btn-sm" type="button" @click="copyText(inboxConfig.token, 'Token')">
              复制
            </button>
          </div>
        </div>

        <div class="field-block">
          <label class="field-label">终端测试命令 (cURL)</label>
          <div class="code-copy-wrapper">
            <pre class="curl-code-snippet"><code>{{ inboxConfig.curlExample }}</code></pre>
            <button
              class="btn btn-ghost btn-sm copy-snippet-btn"
              type="button"
              @click="copyText(inboxConfig.curlExample, '测试命令')"
            >
              复制代码
            </button>
          </div>
        </div>

        <div class="shortcut-tip">
          <strong>📱 如何配置 iOS 快捷指令：</strong>
          <ol class="shortcut-steps">
            <li>在「快捷指令」App 新建一个接收文本或分享输入的动作；</li>
            <li>添加「获取 URL 内容」，方法选 <code>POST</code>，填入上方 Webhook 地址；</li>
            <li>
              请求头添加 <code>X-Inbox-Token: 你的Token</code>，请求体 JSON 传递
              <code>{"content": 快捷指令输入}</code> 即可！
            </li>
          </ol>
        </div>
      </div>
    </section>
  </section>
</template>

<style scoped>
.settings {
  max-width: 720px;
}

/* 表单是一张白面板：字段行 = 左标签 + 右输入框，行间内缩发丝线，
   像系统设置里的分组，而不是一列悬空的输入框。 */
.settings-form {
  padding: 6px 18px 18px;
  background: var(--tile);
  border-radius: 14px;
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.04);
}

.field-block {
  display: grid;
  grid-template-columns: 128px minmax(0, 1fr);
  align-items: center;
  gap: 16px;
  padding: 12px 0;
  border-bottom: 1px solid var(--hairline);
}

.field-block + .field-block {
  margin-top: 0;
}

.field-block .field {
  height: 34px;
}

.field-gap {
  margin-top: var(--space-5);
}

/* 规则清单：满足变绿，未触碰的保持灰，正在输错的显红 */
.rules {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-4);
  margin: var(--space-4) 0 0;
  padding: 0;
  list-style: none;
}

.rule {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--text-xs);
  color: var(--ink-3);
  transition: color var(--dur-2) var(--ease-soft);
}

.rule-dot {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  border: 1px solid currentColor;
  transition:
    background-color var(--dur-2),
    border-color var(--dur-2);
}

.rule.is-off {
  opacity: 0.55;
}

.rule:not(.is-off):not(.is-ok) {
  color: var(--danger);
}

.rule.is-ok {
  color: var(--pen);
}

.rule.is-ok .rule-dot {
  background: var(--pen);
  border-color: var(--pen);
}

.settings-submit {
  display: block;
  width: auto;
  min-width: 128px;
  height: 38px;
  margin: 18px 0 0 auto;
}

/* ───────── 备份状态 ───────── */
.backup {
  margin-top: 24px;
  padding: 18px;
  background: var(--tile);
  border-radius: 14px;
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.04);
}

.backup-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-4);
  margin-bottom: var(--space-3);
}

.backup-title {
  font-family: var(--font-sans);
  font-size: 17px;
  font-weight: 600;
  letter-spacing: -0.01em;
}

.backup-line {
  font-size: var(--text-sm);
  color: var(--ink-2);
  line-height: 1.9;
}

.backup-dim {
  color: var(--ink-3);
}

/* ───────── 维护 ───────── */
.maint-progress {
  margin: var(--space-3) 0 var(--space-3);
  font-size: var(--text-sm);
  font-family: var(--font-mono);
  color: var(--ink-2);
}

.maint-gap {
  margin-top: var(--space-5);
}

/* ───────── 资产体检 ───────── */
.integrity-box {
  margin-top: var(--space-3);
}

.integrity-alert-title {
  margin-bottom: var(--space-2);
  font-weight: 500;
}

.integrity-list {
  margin: 0;
  padding-left: var(--space-4);
  font-size: var(--text-xs);
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.integrity-item {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex-wrap: wrap;
}

.integrity-note-title {
  color: var(--pen);
  text-decoration: underline;
  text-underline-offset: 3px;
}

.integrity-path {
  background: rgba(0, 0, 0, 0.05);
  padding: 1px 4px;
  border-radius: var(--radius-sm);
  font-family: var(--font-mono);
  font-size: 11px;
}

/* ───────── 运行状态 ───────── */
.health-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: grid;
}

.health-row {
  display: grid;
  grid-template-columns: 6px minmax(0, 1fr) auto;
  align-items: center;
  column-gap: 10px;
  row-gap: 4px;
  padding: 10px 0;
  border-bottom: 1px solid var(--hairline);
  font-size: var(--text-sm);
}

.health-list > .health-row:last-child {
  border-bottom: 0;
}

.health-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--ok);
  align-self: center;
}

.health-dot.is-bad {
  background: var(--danger);
}

.health-name {
  min-width: 5em;
  color: var(--ink);
}

.health-state {
  color: var(--ink-2);
  font-variant-numeric: tabular-nums;
}

.health-state.is-bad {
  color: var(--danger);
}

.health-impact {
  grid-column: 2 / -1;
  color: var(--ink-3);
  font-size: var(--text-xs);
}

@media (max-width: 640px) {
  /* 手机上「标签 + 输入框」并排只剩一条窄缝，改为上下两行 */
  .field-block {
    grid-template-columns: 1fr;
    gap: 6px;
    align-items: stretch;
  }

  .settings-form {
    padding: 4px 16px 16px;
  }

  .settings-submit {
    width: 100%;
    margin: 16px 0 0;
  }
}

/* 「服务器上跑的是哪一版」以前只能 ssh 上去翻镜像时间，这里直接显示短 commit */
.health-version {
  margin-top: var(--space-3);
}

.health-version code {
  font-family: var(--font-mono);
  font-size: 0.94em;
  color: var(--ink-2);
}

/* 三种状态共用一种块：底色区分严重程度，不引入新颜色 */
.notice {
  margin-top: var(--space-3);
  padding: var(--space-3) var(--space-4);
  border-left: 2px solid var(--ink-3);
  border-radius: 0 var(--radius) var(--radius) 0;
  font-size: var(--text-sm);
  line-height: 1.8;
}

.notice code {
  font-family: var(--font-mono);
  font-size: 0.9em;
  padding: 0 4px;
  border-radius: 3px;
  background: var(--paper-deep);
}

.notice-warn {
  border-left-color: var(--code-number);
  background: var(--highlight);
  color: var(--ink);
}

.notice-error {
  border-left-color: var(--danger);
  color: var(--danger);
  background: transparent;
}

.notice-ok {
  border-left-color: var(--ok);
  color: var(--ink-2);
  background: var(--pen-soft);
}

/* ───────── 搜索洞察 · 选题雷达 ───────── */
.insights-summary-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: var(--space-3);
  margin: var(--space-4) 0;
}

.insight-tile {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: var(--space-3);
  background: var(--surface);
  border: 1px solid var(--hairline);
  border-radius: var(--radius);
}

.insight-label {
  font-size: 11px;
  color: var(--ink-3);
}

.insight-val {
  font-family: var(--font-mono);
  font-size: 19px;
  font-weight: 600;
  color: var(--pen);
}

.insight-val small {
  font-size: 12px;
  font-weight: normal;
  color: var(--ink-3);
}

.insights-block {
  margin-top: var(--space-4);
  padding: var(--space-3) var(--space-4);
  background: var(--surface);
  border: 1px solid var(--hairline);
  border-radius: var(--radius);
}

.insights-subhead {
  margin: 0 0 var(--space-3);
  font-size: 13px;
  font-weight: 600;
  color: var(--ink);
}

.insights-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.insights-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  font-size: 12px;
  padding-bottom: 6px;
  border-bottom: 1px dashed var(--hairline);
}
.insights-row:last-child {
  border-bottom: none;
  padding-bottom: 0;
}

.insights-query-tag {
  font-family: var(--font-mono);
  font-weight: 500;
  padding: 2px 7px;
  border-radius: 4px;
  background: rgba(164, 67, 58, 0.08);
  color: var(--danger);
}

.insights-query-tag.popular {
  background: var(--pen-soft);
  color: var(--pen);
}

.insights-query-count {
  font-weight: 500;
  color: var(--ink-2);
}

.insights-query-time {
  color: var(--ink-3);
  font-size: 11px;
}

/* ───────── 快捷捕捉与外部剪藏 API ───────── */
.inbox-config-box {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  margin-top: var(--space-4);
}

.copy-input-row {
  display: flex;
  gap: var(--space-2);
  align-items: center;
}

.field-code {
  font-family: var(--font-mono);
  font-size: 12px;
  background: var(--paper-deep);
}

.code-copy-wrapper {
  position: relative;
  background: var(--paper-deep);
  border: 1px solid var(--hairline);
  border-radius: var(--radius);
  padding: var(--space-3);
  overflow-x: auto;
}

.curl-code-snippet {
  margin: 0;
  font-family: var(--font-mono);
  font-size: 11px;
  line-height: 1.6;
  color: var(--ink);
  white-space: pre-wrap;
  word-break: break-all;
}

.copy-snippet-btn {
  margin-top: 8px;
}

.shortcut-tip {
  padding: var(--space-3) var(--space-4);
  background: var(--paper-deep);
  border-left: 3px solid var(--pen);
  border-radius: 0 var(--radius) var(--radius) 0;
  font-size: 12px;
  line-height: 1.7;
}

.shortcut-steps {
  margin: 6px 0 0;
  padding-left: 18px;
}
.shortcut-steps li {
  margin-bottom: 4px;
}
.shortcut-steps code {
  font-family: var(--font-mono);
  background: rgba(0, 0, 0, 0.06);
  padding: 1px 4px;
  border-radius: 3px;
}

.sparkle {
  color: var(--pen);
}

.lightning-icon {
  color: #d97706;
}
</style>
