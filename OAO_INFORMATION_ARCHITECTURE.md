# OAO Information Architecture

## PHASE 1 — Containers
Status: **done**. See module table below.

## PHASE 2 — Feature primary entries
Status: **done**. Each capability has **one primary surface**; secondary UI only redirects.

| Feature | Module | Primary surface | Secondary (redirect only) |
|---------|--------|-----------------|---------------------------|
| AI 对话 | Home | `#aiHomeSidePanel` on `#pageHome` | AI shell / Discover `focus-ai` |
| 交给 OAO (Ask) | Home | `#oaoV2Ask` on `#pageHome` | AI shell / Discover `focus-ask` |
| Web3 导航 | Discover | `#pageNav` | AI shell / drawer `open-discovery` |
| 会议 / 翻译 / 审计 / 知识库 / 任务列表 | AI | `#pageShellAgents` panels | Discover catalog |
| ENS / Time Seat | Identity | `#pageShellIdentity` panels | Discover catalog |
| 开放空间 | Space | `#pageDecentraland` (**frozen**) | Discover `open-dcl` |
| 验证 / 合约总览 | Contract | `#pageShellSettlement` | Discover catalog |
| 登录 | Global | `#walletModal` | any `open-login` |

Runtime: `window.OAO_FEATURES` · `window.openOaoFeature(id)` · redirects via `OAO_SHELL_PANEL_PRIMARY_REDIRECT`.

Stopped: mounting Home/Discover DOM into AI shell embed panels (panels kept, marked `data-oao-deprecate="embed-dual-entry"`).

Also: Home pillars → clickable `showOaoModule`; Discover no longer highlights AI bottom tab; legacy topnav / empty shells marked deprecate.

---

## Modules

| Module | IA id | Container | Primary page / href | Bottom nav |
|--------|-------|-----------|---------------------|------------|
| Home | `home` | in-app | `#pageHome` | — (logo / drawer) |
| AI | `ai` | in-app | `#pageShellAgents` | `#navProductivity` |
| Identity | `identity` | in-app | `#pageShellIdentity` | `#navIdentity` |
| Space | `space` | in-app | `#pageDecentraland` | `#navSpace` |
| Contract | `contract` | in-app | `#pageShellSettlement` | `#navValue` |
| Discover | `discover` | in-app | `#pageNav` | — (drawer / AI shortcut) |
| User | `user` | external | `profile.html` | — |
| Admin | `admin` | external | `admin/` | — |

Runtime registry: `window.OAO_IA` · entry helper: `window.showOaoModule(moduleId)`.

## Hard rules

1. Do not delete working features.
2. Do not rewrite Space / Decentraland internals.
3. Do not duplicate login / wallet / i18n.
4. Do not invent chain or Agent data.
