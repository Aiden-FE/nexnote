---
slug: search-and-recall
order: 4
title: Search and AI recall
summary: Search offline and control which notes AI can access.
---

Press Ctrl+Shift+F or ⌘⇧F. All shows keyword hits in titles, tags, aliases and text first, then adds semantic matches. Select Keywords, Semantic or Tags to narrow results. Use the arrow keys and Enter to open a match.

## Offline indexing

Desktop search runs the bundled multilingual model locally without an API key. Keyword search remains available during indexing. Open Settings → Search and indexing to view progress, pause, resume, rebuild or clear the local semantic index. Clearing preserves notes.

## Knowledge access

Enter allowed and excluded vault-relative paths, one per line. Leave the allowed list empty for the whole vault. Exclusions take precedence. Save the scope before granting access.

With access enabled, retrieval skills can add context automatically. Models with tool support can search, read notes and explore links and tags. Retrieved text may be sent to the chat or writing provider. Select a citation such as [K1] to open a note. Expand the sources to distinguish cited notes from other matches.

## External embeddings

Assign Embedding under AI providers and authorize the target separately in Search and indexing. In-scope notes, future changes and search terms will be sent to that service. Switch back to the bundled model to rebuild locally.
