# CURRENT_FUNCTION_MAP

> PHASE 0 审计产物 · 只读扫描 · 不修改业务代码  
> 扫描日期：2026-08-26  
> 主载体：`OAO.html`（约 24 457 行 / ~1.1 MB）

处理方式约定（禁止写 DELETE，除非确认零依赖）：

| 标签 | 含义 |
|------|------|
| **KEEP** | 必须保留，当前有效 |
| **MOVE** | 保留能力，调整入口/归属 |
| **MERGE** | 与同类能力合并入口 |
| **REFACTOR** | 结构整理，不改行为 |
| **DEPRECATE** | 标记废弃，暂保留代码/DOM，后续确认后清理 |

---

## 1. 全局导航与壳层

| 功能 | 文件 / 关键 ID | 作用 | 状态 | 归属 | 处理 |
|------|----------------|------|------|------|------|
| 顶栏 Logo → 首页 | `OAO.html` `#oaoV2LogoHome` | 回首页 | WORKING | Home | KEEP |
| 语言切换 | `#languageToggle` + `updateLanguage` | zh/en | WORKING | Global | KEEP |
| 主题切换 | `#themeToggle` | light/dark | WORKING | Global | KEEP |
| 登录入口 | `#connectButton` | 打开登录弹层 | WORKING | Global | KEEP |
| 登录弹层（唯一） | `#walletModal` | 钱包 / 微信 / 管理员 | WORKING | Global | KEEP |
| 用户菜单 | `#userMenuContainer` → `profile.html` | 已登录状态 | WORKING | Global | KEEP |
| 移动端抽屉 | `#oaoV2MenuBtn` `#oaoV2Drawer` | 补充导航 | WORKING | Global | KEEP |
| 底栏四模块 | `.nav-menu--four` `#navProductivity/Identity/Space/Value` | 主导航 | WORKING | Global | KEEP |
| 隐藏顶栏 | `#oaoV2TopNav[hidden]` | DOM/i18n 残留 | IDLE | Global | DEPRECATE |
| 路由 | `showPage` + `OAO_BOTTOM_NAV_MAP` | SPA 切换 | WORKING | Global | KEEP |
| Shell 动作 | `handleShellAction` / Discover rail | 跨模块跳转 | WORKING | Global | KEEP |

---

## 2. 首页（Home）

| 功能 | 文件 / 关键 ID | 作用 | 状态 | 归属 | 处理 |
|------|----------------|------|------|------|------|
| Hero / 四支柱 | `#oaoV2Hero` `#oaoV2Pillars` | 品牌与入口说明 | WORKING | Home | KEEP |
| Ask OAO | `#oaoV2Ask` `#oaoAskInput` | 需求输入 → 本地任务草稿 | WORKING · Prototype | Home → Task | KEEP |
| 首页任务条 | `#oaoTaskPanel` | 展示最近草稿 | WORKING · Prototype | Task | KEEP |
| AI 侧栏聊天 | `#aiHomeSidePanel` | 对话入口（需登录） | WORKING · PARTIAL | AI | KEEP |
| AI 联网开关 | `#aiWebSearchToggle` | SearXNG/云搜索 | PARTIAL | AI | KEEP |
| 遗留 Network/Agents/More 卡 | `#oaoV2Network` 等 `hidden` | 旧首页区块 | IDLE | — | DEPRECATE |

---

## 3. AI / 生产力（pageShellAgents）

| 功能 | 文件 / 关键 ID | 作用 | 状态 | 归属 | 处理 |
|------|----------------|------|------|------|------|
| Agents 壳总览 | `#pageShellAgents` | AI 能力桌面 | WORKING | AI | KEEP |
| AI 对话嵌入 | `focus-ai` ← `#aiHomeSidePanel` | 同首页 AI | WORKING | AI | MERGE（单入口多挂载） |
| OAO 工具卡 | `#oaoAgentsToolsCard` | 会议/翻译/审计按钮 | WORKING | AI | KEEP |
| 小O会议 | `#oaoMeetingModal` + `assets/js/oao-meeting-*.js` | 转写/纪要/视频 | PARTIAL | AI | KEEP |
| OAO翻译 | iframe `oao-translate/embed/` | 实时翻译 | WORKING（浏览器路径） | AI | KEEP |
| OAO审计 | iframe `oao-audit/embed/` | 制度/证据实验 | LOCAL-ONLY | AI | KEEP |
| 知识库上传 | `#kbUploadPanel` / `upload*ToLLM` | AnythingLLM 文档 | WORKING（本机） | AI | KEEP |
| Ask 嵌入 | `focus-ask` ← `#oaoV2Ask` | 同首页 Ask | WORKING | Task | MERGE |
| Tasks 面板 | `#shellAgentsPanelTasks` | 本地草稿 CRUD | WORKING · Prototype | Task | KEEP |
| Discover 嵌入 | `open-discovery` ← Web3 导航 | 发现能力 | WORKING | Discover | MOVE（可保留在 AI 壳快捷入口） |
| 空壳 Tasks 页 | `#pageShellTasks` | 重定向到 Agents | STUB | Task | DEPRECATE |

**AI 后端链路（默认）**

| 链路 | 文件 | 状态 |
|------|------|------|
| AnythingLLM 工作区聊天 | `OAO.html` `callLLMAPI` → `:3001` / Worker `/api` | PARTIAL（依赖本机/Tunnel） |
| Ollama 兜底 | `callOllamaChat` → `:11434` | PARTIAL |
| 智谱 GLM | `glm-handler.js`；默认 `OAO_DISABLE_GLM=true` | 代码在、默认关闭 |
| AI Gateway | `scripts/oao-ai-gateway.js`（端口文档不一致风险） | PARTIAL |
| Worker 中转 | `cloudflare/oao-ai-worker.js` | UNKNOWN（未 live 验） |
| AI联网 | `web-search-handler.js` + SearXNG/Serper | PARTIAL |
| MCP / A2A | — | **不存在** |

---

## 4. 身份（pageShellIdentity）

| 功能 | 文件 / 关键 ID | 作用 | 状态 | 归属 | 处理 |
|------|----------------|------|------|------|------|
| Identity 壳 | `#pageShellIdentity` | 身份总入口 | WORKING | Identity | KEEP |
| ENS 扫描器 | `#pageEns` `callENSMain` | ENS 声誉报告 | WORKING | Identity | KEEP |
| Time Seat / Genesis | `#pageTimeSlot` | 叙事 + 外链认领 | WORKING（外链） | Identity / Genesis | KEEP |
| DID 面板 | `did` disabled | 占位 | Coming Soon | Identity | KEEP（占位） |
| Agent 身份 | `agent-id` disabled | 占位 | Coming Soon | Identity | KEEP（占位） |
| 身份页登录/钱包轨 | 已移除 | 曾重复登录 | 已清理 | — | KEEP（维持无重复） |
| `open-login` 动作 | JS 仍可调 `openLoginModal` | 引导全局登录 | WORKING | Global | KEEP |
| `ipfs-ens/index.html` | 跳转 GitHub Pages | 旁路 | IDLE | — | DEPRECATE |

**禁止：** 在身份页再造登录/钱包/语言切换 UI。

---

## 5. 空间（Space）

| 功能 | 文件 / 关键 ID | 作用 | 状态 | 归属 | 处理 |
|------|----------------|------|------|------|------|
| Decentraland 页 | `#pageDecentraland` | DCL 导航/活动/跳转 | WORKING | Space | **KEEP · 禁止擅自改布局与交互** |
| 空壳 Space | `#pageShellSpace` | `showPage` 强制改写到 DCL | STUB | Space | DEPRECATE（仅记录） |
| DCL Events API | events.decentraland.org | 活动列表 | WORKING | Space | KEEP |
| jump / realm / 社区链接 | 页内按钮 | 外链进入世界 | WORKING | Space | KEEP |

**本次工程规则：空间页只允许外层容器最小适配；优化点仅写入报告。**

---

## 6. 合约 / 价值（pageShellSettlement）

| 功能 | 文件 / 关键 ID | 作用 | 状态 | 归属 | 处理 |
|------|----------------|------|------|------|------|
| Settlement 壳 | `#pageShellSettlement` | 价值总入口 | WORKING（文案壳） | Contract | KEEP |
| Verification 面板 | 壳内 | 结果验证说明 | Coming Soon | Contract | KEEP |
| Trust / Escrow / Payment / Asset / Tx / Rights / Reputation | disabled 轨 | 占位 | Coming Soon | Contract | KEEP |
| Open OAO Audit | 链到审计 | 垂直实验入口 | WORKING | Contract → AI | MERGE（入口归 Contract，实现归 AI） |
| 空壳 Verification 页 | `#pageShellVerification` | 重定向 | STUB | Contract | DEPRECATE |
| 链上支付/结算逻辑 | — | — | **不存在** | Contract | 未来 Adapter |

**禁止：** 虚构链上交易、余额、支付成功。

---

## 7. 发现（Discover / pageNav）

| 功能 | 文件 / 关键 ID | 作用 | 状态 | 归属 | 处理 |
|------|----------------|------|------|------|------|
| Discover 枢纽 | `#pageNav` | 全站功能目录 | WORKING | Discover | KEEP |
| Web3 导航收录 | `#oaoDiscoverWeb3` + CSV/JSON | 站点目录 | WORKING | Discover | KEEP |
| Google / Baidu 面板 | `#navPanelGoogle/Baidu` | 搜索引擎壳 | WORKING | Discover | KEEP |
| Discover → 各模块动作 | `data-discover-id` | 跳转 Agents/Identity/DCL/Value | WORKING | Global | KEEP |

---

## 8. 登录 / 钱包 / 权限

| 功能 | 文件 | 作用 | 状态 | 归属 | 处理 |
|------|------|------|------|------|------|
| 钱包签名登录 | `#walletModal` + ethers | 主站会话 | WORKING | Global Auth | KEEP |
| 微信扫码登录 | Worker `/auth/wechat/*` | 主站会话 | PARTIAL（依赖 Worker 配置） | Global Auth | KEEP |
| 管理员口令（主站） | 客户端比对 `OAO_ADMIN_PASSWORD` | **本地测试捷径** | WORKING（弱安全） | Global Auth | KEEP（文档标明非生产） |
| 管理后台登录 | `admin/index.html` + JWT | 独立鉴权 | WORKING（需 Secrets） | Admin | KEEP（勿与主站合并） |
| 个人中心 | `profile.html` | 读会话，无第二登录面 | WORKING | User | KEEP |
| Web3Modal CDN | OAO.html script | WalletConnect 等 | LOADED | Global Auth | KEEP |

---

## 9. 国际化

| 功能 | 文件 | 作用 | 状态 | 归属 | 处理 |
|------|------|------|------|------|------|
| 主字典 | `translations` zh/en ≈553/555 keys | UI 文案 | WORKING | i18n | KEEP |
| 应用函数 | `updateLanguage`（无 `applyLanguage`） | 切换语言 | WORKING | i18n | KEEP |
| data-i18n 钩子 | DOM attributes | 批量绑定 | WORKING | i18n | KEEP |
| 硬编码三元文案 | 多处 `currentLang === 'zh'` | 旁路文案 | PARTIAL | i18n | REFACTOR（逐步进字典） |
| 翻译产品 | `oao-translate/` | **会议/语音翻译**，非 UI i18n | WORKING | AI | KEEP（勿混为一套） |

---

## 10. 任务（Task）— 现状 vs 目标

| 功能 | 文件 | 作用 | 状态 | 归属 | 处理 |
|------|------|------|------|------|------|
| 本地草稿 | `localStorage oao_v2_task_drafts` + `createTaskDraft` | Prototype 列表 | WORKING · 仅本机 | Task | KEEP |
| Matching / Execution / Settlement 引擎 | — | — | **不存在** | Task | 未来 |
| 可视化 TaskFlow（DISCOVER→…→SETTLE） | — | — | **不存在** | Task | 未来 PHASE 4 |
| Agent Registry | — | — | **不存在** | AI / Identity | 未来 |
| Provider Adapter 层（统一） | 仅翻译 server 有 factory；主站为函数级联 | 弱适配 | PARTIAL | Integration | REFACTOR |

---

## 11. 样式与死代码候选（确认前仅 DEPRECATE）

| 项 | 说明 | 处理 |
|----|------|------|
| CSS 八层叠加 | tokens → enterprise → layout → visual → modules → shells → refine → mono + 巨量内联 | REFACTOR（远期收敛） |
| `.oao-toolbar-container` / `#oaoToolbarToggle` | CSS/JS 仍引用，HTML 节点已无 | DEPRECATE |
| `#oaoModIdentityLogin` i18n | DOM 已删 | DEPRECATE |
| 空壳 pages | Space / Tasks / Verification | DEPRECATE |
| 隐藏顶栏 / 隐藏 Home 遗留卡 | 仍被 i18n 触摸 | DEPRECATE |

**清理原则：** 先确认零引用，再物理删除；本阶段不删。

---

## 12. 新四层架构映射（现有 → 目标）

| 目标模块 | 现有映射 | 缺口 |
|----------|----------|------|
| **Home** | `pageHome` hero + Ask + 四支柱 | 文案/任务可视化需强化 |
| **AI** | `pageShellAgents` + aiHome + 会议/翻译/审计/知识库 | Agent 发现、Provider 目录、任务编排 |
| **Identity** | `pageShellIdentity` + ENS + Time Seat | DID / Agent Identity / 信誉实数据 |
| **Space** | `pageDecentraland` | **本次禁止改功能**；未来 OAO 空间扩展 |
| **Contract** | `pageShellSettlement` | Payment/Settlement/Verification Adapter；无链上实现 |
| **Task（横切）** | Ask + localStorage 草稿 | 统一 Task 对象、步骤可视化、跨模块流转 |
| **Admin** | `admin/index.html` | Agent/Provider/Task 监控预留 |
| **User** | `profile.html` | 与 Identity 信息对齐 |

---

## 13. 数据源真实性矩阵

| 能力 | 真实数据源 | 当前表现 |
|------|------------|----------|
| AI 对话 | AnythingLLM / Ollama /（可选）GLM | 本机可工作；外网依赖 Tunnel |
| 会议转写 | 浏览器 STT | 真实 |
| 翻译 | MyMemory 等 / 可选本地 AI | 真实（轻量路径） |
| 审计 | IndexedDB + 可选 LLM | 真实（本地） |
| ENS 分析 | Worker analyzer + 回退 API | 真实（有回退） |
| DCL 活动 | Decentraland Events API | 真实 |
| 任务撮合 | — | 无 · 勿伪造 |
| 链上支付/结算 | — | 无 · Coming Soon |
| Agent Registry / ERC-8004 / A2A / MCP | — | 无 · 勿伪造 |
| 微信登录 | Worker | 依赖配置 |
| 管理后台 | Worker JWT + D1 | 依赖 Secrets |

---

## 14. 第三方可接入清单（未来 Adapter，非本次实现）

| 标准 / 服务 | 用途 | 现状 |
|-------------|------|------|
| OpenAI / Anthropic / Google / DeepSeek | AI Provider | 未统一 Adapter |
| AnythingLLM / Ollama | 本地知识库与模型 | 已用 |
| Zhipu GLM | 云端兜底 | 代码在、默认关 |
| ENS | 身份 | 已用扫描器 |
| ERC-8004 | Agent Identity | 未实现（有外链 8004scan） |
| A2A / MCP | Agent / Tool 协议 | 未实现 |
| EVM / Wallet | 登录与未来结算 | 登录已用 |
| Decentraland | 空间 | 已用导航页 |
| x402 / 支付协议 | 结算 | 未实现 |
| SearXNG / Serper | 联网检索 | 部分已用 |

---

*本文件为审计基线。进入 PHASE 1 前须经产品确认。*
