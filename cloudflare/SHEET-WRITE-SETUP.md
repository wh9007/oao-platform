# OAO Discovery → Google Sheet 写入配置说明

## 为什么「批量批准」是 0/20？

Worker 当前**没有**配置这两个密钥：

- `GOOGLE_SHEET_APPEND_URL`（Apps Script Web App 地址）
- `GOOGLE_SHEET_APPEND_SECRET`（与脚本里一致的共享密钥）

没有它们时，批准只会失败并返回 `sheet_write_not_configured`，**不会**写入 Google。

正式目录目前只能**读取**公开 CSV；**写入**必须走你账号下的 Apps Script。

---

## 一次性配置（约 5 分钟）

### 1. 打开正式导航表，部署脚本

1. 打开 OAO 导航用的 Google 表格  
2. **扩展程序 → Apps 脚本**  
3. 粘贴本仓库文件：`cloudflare/apps-script/discovery-sheet-write.gs`  
4. **项目设置 → 脚本属性** 新增：
   - 属性：`OAO_APPEND_SECRET`
   - 值：自定一串密钥（例如 `oao-sheet-write-2026`，至少 8 位）  
5. **部署 → 新建部署 → 类型选「网页应用」**
   - 执行身份：**我**
   - 具有访问权限的用户：**任何人**
6. 部署后复制 **网页应用 URL**（以 `/exec` 结尾）

### 2. 写入 Worker 密钥并部署

在本机 PowerShell：

```powershell
cd cloudflare
.\setup-sheet-write.ps1
```

按提示粘贴 Web App URL 和同一密钥。

或手动：

```powershell
cd cloudflare
npx wrangler secret put GOOGLE_SHEET_APPEND_URL
npx wrangler secret put GOOGLE_SHEET_APPEND_SECRET
npx wrangler deploy
```

### 3. 再试批准

打开「系统管理平台 → Discovery」：

1. 若队列空了，先点「开始发现」  
2. 勾选候选 → 「批量批准」  
3. 成功时应显示 `成功 N/N`，表格中会出现新行  

---

## 表格列（不要改）

`ID | 网站类型 | 网站名称 | 网址 | 网站说明 | 联系邮箱`
