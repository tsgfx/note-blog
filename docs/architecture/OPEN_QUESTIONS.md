# Open architecture & product questions

Completed governance batches (B1–B25, F10–F19) and their verification records live in git history. Their enforceable boundaries are covered by `LayeringArchitectureTest`, the frontend ownership tests, and the ESLint API-client rule.

## Research

- **R1 — NoteService boundaries.** Write lifecycle vs publishing lifecycle vs indexing/batch orchestration. Map transaction synchronization and async indexing callers before splitting.
- **R2 — Giant Vue views.** `NotesView`, `NoteEditorView`, `NoteDetailView`, `HomeView`, `BlogView`, `AskDrawer`: map state ownership; extract only cohesive logic with reuse or independent testability, not cosmetic splitting.
- **R3 — Configuration contract inventory.** Inventory env vars, YAML defaults, compose mappings and deploy-script dependencies before changing typed config. Do not mechanically replace working `@Value` uses.
- **R4 — Error taxonomy and retry behavior.** Map domain errors, user-facing messages, and retry/idempotency expectations for publish/index/LLM operations.
- **R6 — HTTP client lifecycle.** Keep `LlmStreamingClient`'s reusable client; do not add a generic HTTP utility unless it owns real shared semantics.

## Open product decisions

- **Publishing review.** Release by library in batches and review titles/summaries; once crawled, unpublishing cannot undo exposure.
- **Standalone search page.** Semantic search is only exposed through ask; public blog-list search is still keyword LIKE.
- **Public read-model DTO size.** Shrinking a public response shape is an external-contract decision.
- **Legacy `library` query compatibility.** Retained for existing bookmarks.
- **Code-highlight languages.** Editor offers `dockerfile`, `nginx`, `vue`; reader uses `highlight.js/lib/common`, where `dockerfile`/`nginx` are unregistered and `vue` has no upstream module. Decide register, alias, or remove options.
- **Numeric note IDs in editor links.** Some links use numeric IDs while the route parameter is `slug`; decide whether this is intentional compatibility or a broken link before changing behavior.

## Explicit non-goals

- Redis / message queue.
- Flyway/Liquibase until schema changes accumulate past 3.
- Micro-frontends or splitting the service.
- Coverage percentage targets.
