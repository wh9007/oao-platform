# CURRENT_ARCHITECTURE

> PHASE 0 审计产物 · 只读扫描 · 不修改业务代码  
> 扫描日期：2026-08-26  
> 对照产品目标：OAO = AI × Identity × Space × Contract 的连接层（DISCOVER → CONNECT → EXECUTE → VERIFY → SETTLE）

---

## 1. 一句话现状

OAO.ETH 当前是一个以 **`OAO.html` 单页应用** 为核心的 Web3 入口站点：

- 底栏四模块（AI / 身份 / 空间 / 合约）已成型；
- AI 工具链（对话、会议、翻译、审计、知识库）能力真实存在，但偏「本机服务聚合」；
- 身份以 ENS 扫描 + 全局登录为主，DID/Agent 身份为占位；
- 空间是完整的 Decentraland 导航页（**本次禁止擅自改**）；
- 合约页是诚实的 Coming Soon 壳，**没有**链上支付/结算实现；
- 「任务」仅有本地草稿 Prototype，**没有**可视化 TaskFlow，也没有撮合/执行引擎。

与目标产品相比：连接层叙事已在首页出现，但系统尚未以 Task 为中枢运转。

---

## 2. 仓库结构（运行时视角）

```
OAO.eth/
├── index.html                 # → OAO.html
├── OAO.html                   # 主 SPA（DOM + 内联 CSS/JS 巨石）
├── profile.html               # 个人中心（依赖主站会话）
├── admin/index.html           # 管理后台（独立鉴权）
├── assets/
│   ├── css/oao-*.css          # 设计 token + v2 布局/壳/模块层
│   ├── js/                    # 会议纪要/KB、platform-api
│   └── data/                  # 导航站点数据
├── oao-translate/             # 翻译 embed + 可选 Node server
├── oao-audit/                 # 审计 embed（IndexedDB）
├── cloudflare/                # Worker：AI 代理、搜索、会议、用户/管理 API
├── scripts/                   # 本机网关、Tunnel、开发服务器
├── local-config.js            # 本机密钥/端点（勿提交）
└── ipfs-ens/                  # 旁路跳转页
```

**架构特征：** 前端巨石 + 若干 iframe 子系统 + Cloudflare Worker 边缘代理 + 本机 AI 栈。

---

## 3. 运行时信息架构

```
┌──────────────────────── Topbar（全局唯一）────────────────────────┐
│ Logo | (hidden topnav) | Menu | Lang | Theme | Login / User      │
└──────────────────────────────────────────────────────────────────┘
┌──────────────────────── mainContent ─────────────────────────────┐
│ pageHome          │ Hero + Ask + Pillars + AI side panel         │
│ pageShellAgents   │ AI 桌面：对话/工具/会议/翻译/审计/知识库/任务 │
│ pageShellIdentity │ ENS / Genesis / DID·Agent(Soon)              │
│ pageDecentraland  │ Space 真页面（禁止擅自改）                    │
│ pageShellSettlement│ Contract 壳 + Coming Soon + Audit 入口      │
│ pageNav           │ Discover 目录 + Web3 导航                     │
└──────────────────────────────────────────────────────────────────┘
┌──────────────── Bottom nav（四模块）─────────────────────────────┐
│  AI(Productivity)  │  Identity  │  Space(DCL)  │  Contract(Value) │
└──────────────────────────────────────────────────────────────────┘
```

路由：`showPage(pageId)` + shell panel `data-shell-panel` + Discover `data-discover-id`。

---

## 4. 技术栈与依赖

| 层 | 技术 |
|----|------|
| UI | 原生 HTML/CSS/JS（无 React/Vue 主栈） |
| 钱包 | ethers + Web3Modal CDN |
| AI 本地 | AnythingLLM、Ollama、可选 Whisper |
| AI 云 | Cloudflare Worker → 可选智谱 GLM |
| 搜索 | SearXNG / Serper / 前端可选 Tavily·Brave |
| 存储 | localStorage、IndexedDB（审计）、D1（管理/用户，Worker） |
| 会议视频 | Worker Durable Object WebSocket |
| i18n | 内嵌 `translations` + `updateLanguage` |
| 样式 | CSS 变量 tokens + 多层 v2 覆盖 + 大量内联样式 |

---

## 5. 认证与会话模型

```
                    ┌────────────┐
   connectButton →  │ walletModal│ ← 唯一用户登录面
                    └─────┬──────┘
           ┌──────────────┼──────────────┐
           ▼              ▼              ▼
      钱包签名         微信扫码       管理员口令(本地测试)
           │              │              │
           └──────────────┼──────────────┘
                          ▼
              isOAOAuthenticated()
                          │
          ┌───────────────┼───────────────┐
          ▼               ▼               ▼
     AI / 工具门闩    profile.html    （同步 Worker 可选）

另：admin/index.html ──JWT── Worker admin-api  （独立系统，勿合并）
```

---

## 6. AI 调用链路（现状）

```
用户消息 (需登录)
    │
    ├─ AI联网? ──► Worker /web-search 或直连搜索 API ──► Ollama 摘要
    │
    └─ callLLMAPI
           ├─ 默认：AnythingLLM workspace chat (oaoeth)
           ├─ 失败：Ollama /api/chat
           └─ 仅当强制开启：Worker /glm/chat → 智谱
```

**结论：** OAO 已在「聚合外部 AI 能力」方向上，但 Provider 层仍是函数级联，不是可插拔 Adapter 目录。

---

## 7. 任务系统现状（与目标差距）

| 目标 | 现状 |
|------|------|
| 统一 Task 对象 | 仅有 localStorage 草稿字段 |
| 步骤可视化 TaskFlow | **无** |
| DISCOVER / CONNECT / EXECUTE / VERIFY / SETTLE | **无引擎** |
| Agent 选择与调用 | **无 Registry** |
| 验证与结算 | Contract 壳 Coming Soon |
| 跨模块任务状态 | Ask → Agents Tasks 面板（弱连接） |

这是后续重构的**中枢缺口**，也是产品差异化关键。

---

## 8. 重复与风险

### 8.1 已较好避免的重复

- 登录弹层全局唯一（身份页登录轨已移除）
- 语言/主题全局唯一
- Space 不走空壳，直达 Decentraland

### 8.2 仍存在的重复 / 残留

- AI 对话可从首页侧栏与 Agents `focus-ai` 双挂载（能力同一 DOM，入口双重）→ **MERGE 导航心智**
- Ask 可从首页与 Agents `focus-ask` 双挂载 → 可接受，需统一「任务」语义
- 隐藏顶栏、遗留 Home 卡、空壳 page、旧 toolbar CSS/JS → **DEPRECATE**
- CSS 多层 `!important` 叠加 → 维护成本高
- Gateway 端口文档与脚本不一致 → 运维风险
- 主站 admin 口令 vs Worker admin 密码 → 两套，需文档区分

### 8.3 安全注意

- 前端不得硬编码生产 API Key / Private Key（`local-config.js` 应 gitignore）
- 主站管理员口令比对在客户端，仅适测试
- 钱包操作须走标准钱包接口（现状符合）

---

## 9. 与目标产品架构的差距总览

```
目标闭环：
  需求 → 理解 → 发现能力 → 选 Agent → 执行 → 验证 → 结算 → 空间/信誉

当前能力：
  需求(Ask草稿) → …断层… → (人工使用 AI 工具) → …断层… → (无结算)
                      ↑
                 ENS 可查询身份，但未接入任务
                 DCL 可进入空间，但未接入任务结果
                 Contract 页仅占位
```

| 能力域 | 成熟度 | 说明 |
|--------|--------|------|
| 入口与四模块导航 | ★★★★☆ | 结构清晰，可继续收敛文案 |
| AI 工具聚合 | ★★★★☆ | 会议/翻译/审计/对话真实可用 |
| 身份 | ★★★☆☆ | ENS 强；Agent/DID 弱 |
| 空间 | ★★★★☆ | DCL 页完整（冻结改动） |
| 合约/结算 | ★☆☆☆☆ | 仅壳 |
| 任务中枢 | ★☆☆☆☆ | 草稿 Prototype |
| Provider/Adapter | ★★☆☆☆ | 隐式级联，缺统一层 |
| Admin | ★★☆☆☆ | 独立后台存在，未管 Agent/Task |

---

## 10. 建议的重构约束（进入编码前）

1. **先建 Task 数据模型与 TaskFlow UI**，再谈 Agent Registry。  
2. **不删**会议/翻译/审计/对话/ENS/DCL/登录。  
3. **不改** `pageDecentraland` 内部交互（仅可记建议）。  
4. **不造**第二套登录/语言/钱包。  
5. **不伪造**链上支付、Agent 列表、信誉分数。  
6. 新增能力走 **Adapter 接口 + Coming Soon / Not Connected**。  
7. 用**最少 diff**换清晰 IA：优先归类入口与文案，其次抽组件，最后清死代码。  
8. 所有新文案进 `translations`。  

---

## 11. 推荐实施相位（与需求文档对齐，待确认后开工）

| Phase | 内容 | 改码？ |
|-------|------|--------|
| **0** | 本审计（FUNCTION_MAP + ARCHITECTURE） | 否 |
| **1** | 新信息架构容器对齐（Home/AI/Identity/Space/Contract） | **已完成** · 见 `OAO_INFORMATION_ARCHITECTURE.md` |
| **2** | 功能归类：单入口、消双重导航心智 | **已完成** · 见 `OAO_INFORMATION_ARCHITECTURE.md` PHASE 2 |
| **3** | UI 体系统一（字体/间距/壳） | **已完成** · 见 `oao-v2-system.css` + `OAO_EXECUTION_PLAN.md` |
| **4** | Task + TaskFlow 可视化（可先半自动） | **已完成** · 见 `oao-taskflow.js` + `OAO_EXECUTION_PLAN.md` |
| **5** | Provider/Agent Adapter 接口 | **已完成** · `oao-adapters.js` |
| **6** | 身份关联模型（User–Wallet–ENS–Agent） | **已完成** · IdentityModel |
| **7** | Payment/Settlement/Verification Adapter 预留 | **已完成** · Coming Soon UI |
| **8** | Space 兼容检查（不改功能） | **已完成** · `SPACE_COMPAT_CHECK.md` |
| **9** | 死代码清理 + 全量回归 | **已完成** · deprecate 保留 + 冒烟 |

---

## 12. 审计结论

当前项目**已经具备**作为「连接层」产品的骨架与一批真实工具能力；**尚未具备**以任务为中枢的编排、验证与结算闭环。

下一步不应是「推倒重做网站」，而应是：

> 在保护现有有效功能的前提下，把导航心智、任务对象、Adapter 边界和 UI 系统对齐到 OAO 四层闭环。

**PHASE 0 完成。等待确认后进入 PHASE 1。**
