# OAO.ETH 总计划执行书

> 白皮书式执行台账 · 每完成一项即在此标记  
> 产品定位：OAO = AI × Identity × Space × Contract 的连接层  
> 硬约束：不破坏有效功能 · 不改 Space 内部 · 不造第二套登录/语言/钱包 · 不伪造链上/Agent 数据

**当前焦点：** —（PHASE 0–9 全部完成）  
**总进度：** 10 / 10 阶段完成  
**台账版本：** 2026-08-26  
**对照文档：** `CURRENT_FUNCTION_MAP.md` · `CURRENT_ARCHITECTURE.md` · `OAO_INFORMATION_ARCHITECTURE.md` · `SPACE_COMPAT_CHECK.md`  
**可视化看板：** Cursor Canvas `oao-execution-plan.canvas.tsx`

---

## 0. 进度总览

| Phase | 名称 | 状态 | 完成日 |
|-------|------|------|--------|
| 0 | 现状审计 | ✅ 已完成 | 2026-08-26 |
| 1 | 信息架构容器 | ✅ 已完成 | 2026-08-26 |
| 2 | 功能归类 / 单入口 | ✅ 已完成 | 2026-08-26 |
| 3 | UI 体系统一 | ✅ 已完成 | 2026-08-26 |
| 4 | Task + TaskFlow | ✅ 已完成 | 2026-08-26 |
| 5 | Provider / Agent Adapter | ✅ 已完成 | 2026-08-26 |
| 6 | 身份关联模型 | ✅ 已完成 | 2026-08-26 |
| 7 | 合约接口预留 | ✅ 已完成 | 2026-08-26 |
| 8 | Space 兼容检查 | ✅ 已完成 | 2026-08-26 |
| 9 | 死代码清理 + 回归 | ✅ 已完成 | 2026-08-26 |

图例：✅ 已完成 · 🔄 进行中 · ⬜ 未开始 · ⏸ 暂停 · ❌ 取消

---

## 1. PHASE 0 — 现状审计 ✅

- [x] 扫描主导航 / 壳层 / 功能域
- [x] 产出 `CURRENT_FUNCTION_MAP.md`
- [x] 产出 `CURRENT_ARCHITECTURE.md`
- [x] 确认 Space 冻结范围与禁止项

**标记：** ✅ 2026-08-26

---

## 2. PHASE 1 — 信息架构容器 ✅

- [x] `data-oao-module` / `data-oao-ia`
- [x] `window.OAO_IA` + `showOaoModule`
- [x] 文案对齐：生产力→AI，价值→合约
- [x] Space `data-oao-space-frozen`
- [x] `OAO_INFORMATION_ARCHITECTURE.md`
- [x] 冒烟通过

**标记：** ✅ 2026-08-26

---

## 3. PHASE 2 — 功能归类 / 单入口 ✅

- [x] `window.OAO_FEATURES` + `openOaoFeature`
- [x] AI 对话 / Ask 主入口 = 首页
- [x] Web3 导航主入口 = 发现页
- [x] 停止双重 embed
- [x] 四支柱可点击
- [x] 冒烟通过

**标记：** ✅ 2026-08-26

---

## 4. PHASE 3 — UI 体系统一 ✅

- [x] `assets/css/oao-v2-system.css`
- [x] Header / Sidebar / Content / Typography / Buttons / Cards / Modal
- [x] TaskFlow 视觉原语
- [x] 冒烟通过；Space 未改内部

**标记：** ✅ 2026-08-26

---

## 5. PHASE 4 — Task + TaskFlow ✅

- [x] `assets/js/oao-taskflow.js` schema v2
- [x] 首页 + AI 面板 TaskFlow 联动
- [x] Ask / 列表打通
- [x] Prototype 诚实标注

**标记：** ✅ 2026-08-26

---

## 6. PHASE 5 — Provider / Agent Adapter ✅

- [x] `ProviderAdapter` / `AgentAdapter` / `ToolAdapter` / `ApiAdapter`（`oao-adapters.js`）
- [x] MCP / A2A 插槽返回 `not_connected`
- [x] AI 壳「外部能力接口」UI：Not Connected / Coming Soon / Local（不伪造 Agent 列表）

**产物：** `assets/js/oao-adapters.js` · `#shellAgentsAdapterCard`  
**标记：** ✅ 2026-08-26

---

## 7. PHASE 6 — 身份关联模型 ✅

- [x] `IdentityModel`：User–Wallet–ENS–Agent
- [x] 默认 empty；Agent 永不伪造；仅在有真实会话时 `syncFromSession`
- [x] 身份壳「身份关联」UI

**产物：** `#shellIdentityModelCard` · `window.OAO_ADAPTERS.IdentityModel`  
**标记：** ✅ 2026-08-26

---

## 8. PHASE 7 — 合约接口预留 ✅

- [x] `PaymentAdapter` / `SettlementAdapter` / `VerificationAdapter`
- [x] 合约页状态：Coming Soon（不模拟交易）

**产物：** `#shellSettlementAdapterCard`  
**标记：** ✅ 2026-08-26

---

## 9. PHASE 8 — Space 兼容检查 ✅

- [x] 只读检查跳转 / 活动 / 布局（见 `SPACE_COMPAT_CHECK.md`）
- [x] **未**修改 DCL 页内部

**标记：** ✅ 2026-08-26

---

## 10. PHASE 9 — 清理与回归 ✅

### Deprecate 清单（保留 DOM，不硬删，避免破坏依赖）

| 项 | 标记 |
|----|------|
| `#oaoV2TopNav` | `data-oao-deprecate` |
| `#oaoV2Network` / `#oaoV2Agents` legacy | `data-oao-deprecate` |
| AI 壳 embed 面板（focus-ai / ask / discovery） | `embed-dual-entry` |
| `#pageShellTasks` / `#pageShellVerification` stubs | `data-oao-deprecate` |

运行时统计：`[data-oao-deprecate]` = 8（保留待后续确认零依赖后再物理删除）

### 回归冒烟（2026-08-26）

- [x] 首页 / AI / 身份 / 空间 / 合约 模块切换
- [x] 登录弹层 `#walletModal` 仍在
- [x] 语言切换控件仍在
- [x] TaskFlow / OAO_TASK / OAO_FEATURES 仍在
- [x] Space frozen + oao.dcl.eth 入口仍在
- [x] 会议 / 翻译 / 审计 DOM 仍在（未删功能）

**标记：** ✅ 2026-08-26

---

## 11. 变更日志（执行标记流水）

| 时间 | Phase | 动作 |
|------|-------|------|
| 2026-08-26 | 0 | ✅ 审计完成 |
| 2026-08-26 | 1 | ✅ IA 容器 |
| 2026-08-26 | 2 | ✅ 单入口 |
| 2026-08-26 | — | 📄 建立本执行书 + Canvas |
| 2026-08-26 | 3 | ✅ UI 系统层 |
| 2026-08-26 | 4 | ✅ Task/TaskFlow |
| 2026-08-26 | 5–7 | ✅ Adapters + IdentityModel + 合约预留 UI |
| 2026-08-26 | 8 | ✅ Space 兼容检查报告 |
| 2026-08-26 | 9 | ✅ Deprecate 清点 + 全量回归冒烟 |

---

## 12. 维护规则

1. 完成项将 `- [ ]` 改为 `- [x]`。  
2. 完成 Phase 后更新总览与变更日志。  
3. Space 内部改动须用户明确授权。  
4. deprecate 项物理删除前须确认零依赖。
