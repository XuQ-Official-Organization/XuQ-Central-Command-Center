# Knowledge search index implementation notes

**Status:** schema, write-path indexing, bounded resumable backfill, and exact token-row verification are implemented in PR #63; indexed search cutover remains disabled.

## Current behavior

- `knowledge_documents` remains the authoritative source.
- `knowledge_search_tokens` is a derived, ordinary relational D1 table, not an FTS virtual table.
- The tokenizer normalizes Unicode text with NFKC and locale-independent lowercase, splits on Unicode letters/numbers, caps token length at 64 code points, caps unique terms at 512 per document, and caps per-field hit counts at 1,000.
- Title, description, body, and tags are represented by separate hit counters. The index stores tokens and counts only; it does not copy document content or source URLs.
- Document creation writes index rows in the same D1 batch as the document, immutable version, and audit event.
- Content-changing updates condition index replacement on the expected post-update document version and exact indexed fields. This avoids replacing the index from a stale concurrent update.
- Each index insert statement is bounded to at most 70 rows (910 bind parameters in the guarded update path).
- The existing LIKE search remains the active search implementation. It is intentionally not switched to the new table until legacy records are backfilled and readiness is verified.
- A companion per-document marker records indexed version and token count, including zero-token documents. New and updated documents reset verification until the exact token rows are checked.
- Owner-scoped API operations expose bounded keyset backfill, exact row verification, and readiness status. Each request processes at most 10 documents; the Knowledge UI provides a maintenance control that continues using the returned cursor.
- Verification compares normalized token rows and field hit counts, not only row counts. The readiness status becomes true only when every owner document has a matching version marker and a successful verification timestamp.

## Migration and release ordering

- PR #57 supplies migration 0024 for backup restore receipts.
- PR #63 supplies migration 0025 for Knowledge tokens.
- Keep these migrations in numeric order. Neither migration has been applied to staging or production by this work.
- The token table is derived data and must remain excluded from portable backup v2 exports. After any approved restore, rebuild the index before enabling index-only queries.

## Remaining acceptance criteria

1. Integrate multi-term indexed search with deterministic ranking and status filters, while using LIKE fallback for any unindexed/rebuilding owner or document.
2. Test owner isolation, foreign-key cascade, token replacement, concurrent update behavior, query ranking, and fallback against a real SQLite/D1-compatible integration database.
3. Test backup export exclusion and post-restore rebuild behavior.
4. Apply migration 0025 only after explicit owner approval; do not change production/staging data or deploy without separate approval.
