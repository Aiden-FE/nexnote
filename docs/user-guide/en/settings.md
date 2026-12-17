---
slug: settings
order: 10
title: Settings & Shortcuts
summary: Find each settings section and customize keys with the shortcut table.
---

Settings are organized by section, with a search box at the top. This chapter lists what each section covers.

![The General settings section](/screenshots/macos-settings-zh.png "Theme, interface language, fonts, translation target and help entry live in General. Captured on macOS; features are identical across platforms.")

## Settings sections

| Section | Contents |
| --- | --- |
| General | Theme, interface language, fonts and sizes, default translation target, startup behavior, help entry |
| Editor | Vault editor behavior: autosave interval, filename bound to title, code theme, Vim mode |
| AI | Provider profiles and feature bindings (chat / writing / translation / embeddings) |
| Git | Bundled or system Git; current vault auto-commit, commit identity and branch settings |
| Network | Product-level proxy policy, per-surface switches (AI / Git / app updates / app session) and separate overrides |
| Plugins | Install / enable / inspect capabilities |
| Retrieval skills | Enable, reorder, tune |
| Shortcuts | View and rebind every command |
| Updates | Update channel, launch check, auto-download |
| About | Version and links |

Searching settings jumps to the relevant section and also finds items that only appear in a specific section.

## Network and proxy

Network settings define one product-level proxy policy with independent switches for AI requests, Git HTTP(S) operations, app updates and the app session. All four switches are off by default; a disabled surface connects directly and does not inherit host proxy environment variables.

When a surface is enabled, `Follow system` uses Chromium's system proxy resolution, including PAC, auto-discovery and OS exceptions; `Direct` never uses a proxy; custom mode uses the configured server. Fill in the username and password when a system or custom proxy requires authentication. Loopback and matching bypass hosts always connect directly. AI and Git can use separate proxy overrides while their surface is enabled. Git SSH remotes remain controlled by SSH configuration, and links opened in the system browser remain controlled by that browser.

## Shortcuts

The shortcut table lists every command and its current binding. Click an entry to rebind it, or disable a command. Common defaults:

| Action | Shortcut |
| --- | --- |
| Command palette | `⌘K` |
| Full-text search | `⌘⇧F` |
| New tab | `⌘T` |
| Source ↔ split | `⌘E` |
| Preview ↔ edit | `⌘⇧E` |

## Resetting settings

If a setting gets misconfigured, you can restore its default in that section; shortcuts can also be restored one by one. Settings persist on this machine and are never written into the vault.
