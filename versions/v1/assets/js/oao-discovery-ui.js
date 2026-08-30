/**
 * OAO Discovery Engine UI — AI shell console
 * Starts Discovery Job via Worker; shows phases + summary.
 * Admin approve/reject happens in admin/index.html (JWT).
 */
(function (global) {
  'use strict';

  const PHASES = [
    { id: 'ETH', label: '.eth / ENS' },
    { id: 'TRAFFIC', label: '热门网站' },
    { id: 'COMPARING', label: '数据比对' },
    { id: 'CLASSIFYING', label: 'AI 分析' },
    { id: 'WAITING_REVIEW', label: '等待审核' },
  ];

  function workerBase() {
    if (global.OAOPlatform && typeof global.OAOPlatform.resolveWorkerBaseUrl === 'function') {
      return global.OAOPlatform.resolveWorkerBaseUrl();
    }
    if (global.OAO_WORKER_URL) return String(global.OAO_WORKER_URL).replace(/\/$/, '');
    return 'https://oao-ai.wh529007.workers.dev';
  }

  function adminToken() {
    try { return localStorage.getItem('oao_admin_worker_token') || ''; } catch (_) { return ''; }
  }

  function isMainSiteAdmin() {
    try {
      return !!localStorage.getItem('oao_admin_session');
    } catch (_) { return false; }
  }

  function el(id) {
    return document.getElementById(id);
  }

  function setText(id, text) {
    const node = el(id);
    if (node) node.textContent = text;
  }

  function phaseMark(phase, current) {
    const order = ['DISCOVERY_STARTED', 'COLLECTING', 'NORMALIZING', 'ENRICHING', 'DEDUPLICATING', 'COMPARING', 'CLASSIFYING', 'WAITING_REVIEW', 'SYNCING', 'SYNCED', 'FAILED'];
    const map = {
      ETH: ['COLLECTING', 'NORMALIZING', 'ENRICHING', 'DEDUPLICATING', 'COMPARING', 'CLASSIFYING', 'WAITING_REVIEW', 'SYNCED'],
      TRAFFIC: ['NORMALIZING', 'ENRICHING', 'DEDUPLICATING', 'COMPARING', 'CLASSIFYING', 'WAITING_REVIEW', 'SYNCED'],
      COMPARING: ['COMPARING', 'CLASSIFYING', 'WAITING_REVIEW', 'SYNCED'],
      CLASSIFYING: ['CLASSIFYING', 'WAITING_REVIEW', 'SYNCED'],
      WAITING_REVIEW: ['WAITING_REVIEW', 'SYNCED'],
    };
    if (current === 'FAILED') return phase === 'ETH' ? '✗' : '○';
    const done = map[phase] || [];
    if (done.includes(current)) return '✓';
    if (current === 'COLLECTING' && (phase === 'ETH' || phase === 'TRAFFIC')) return '●';
    return '○';
  }

  function renderPhases(current) {
    const host = el('oaoDiscoveryPhases');
    if (!host) return;
    host.innerHTML = PHASES.map((p) => {
      const mark = phaseMark(p.id, current);
      const cls = mark === '✓' ? 'is-done' : mark === '●' ? 'is-active' : mark === '✗' ? 'is-fail' : '';
      return `<li class="oao-discovery-phase ${cls}"><span class="oao-discovery-phase-mark">${mark}</span><span>${p.label}</span></li>`;
    }).join('');
  }

  function renderStats(job) {
    const stats = job?.stats || {};
    const by = job?.byStatus || {};
    setText('oaoDiscoveryStatNew', String(by.NEW != null ? by.NEW : (stats.new || 0)));
    setText('oaoDiscoveryStatUpdate', String(by.UPDATE != null ? by.UPDATE : (stats.update || 0)));
    setText('oaoDiscoveryStatUnchanged', String(stats.unchanged || 0));
    setText('oaoDiscoveryStatTotal', String(stats.candidates || ((by.NEW || 0) + (by.UPDATE || 0))));
    const msg = job?.error
      ? ('失败：' + job.error)
      : (job?.status === 'WAITING_REVIEW'
        ? '发现完成，候选已进入管理员审核队列（不会自动写入 Google）。'
        : (job?.status === 'FAILED' ? '发现失败' : '正在扫描指定来源……'));
    setText('oaoDiscoveryStatusMsg', msg);
  }

  async function fetchJob(jobId) {
    const res = await fetch(workerBase() + '/api/discovery/jobs/' + encodeURIComponent(jobId), {
      headers: { Accept: 'application/json' },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.message || data.error || ('HTTP ' + res.status));
    return data.job;
  }

  async function runDiscovery(options) {
    const statusEl = el('oaoDiscoveryStatusMsg');
    const runBtn = el('oaoDiscoveryRunBtn');
    if (runBtn) runBtn.disabled = true;
    renderPhases('COLLECTING');
    setText('oaoDiscoveryStatusMsg', '正在启动 Discovery Job……');

    try {
      const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
      const token = adminToken();
      const path = token ? '/admin/api/discovery/run' : '/api/discovery/run';
      if (token) headers.Authorization = 'Bearer ' + token;

      const res = await fetch(workerBase() + path, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          channels: ['ETH', 'TRAFFIC'],
          ethLimit: 20,
          trafficTopN: 20,
          fast: !!(options && options.fast),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        renderPhases('FAILED');
        setText('oaoDiscoveryStatusMsg', '失败：' + (data.message || data.error || ('HTTP ' + res.status)));
        return data;
      }

      const jobId = data.jobId;
      setText('oaoDiscoveryJobId', jobId || '—');
      if (data.ok) {
        renderPhases('WAITING_REVIEW');
        renderStats({
          status: data.status,
          stats: data.stats,
          byStatus: {
            NEW: data.stats?.new,
            UPDATE: data.stats?.update,
          },
        });
        await renderPreviewList(jobId);
      } else {
        renderPhases('FAILED');
        setText('oaoDiscoveryStatusMsg', '失败：' + (data.error || 'discovery_failed'));
      }

      if (jobId) {
        try {
          const job = await fetchJob(jobId);
          renderPhases(job.phase || job.status);
          renderStats(job);
        } catch (_) { /* keep first paint */ }
      }
      return data;
    } catch (err) {
      renderPhases('FAILED');
      setText('oaoDiscoveryStatusMsg', '失败：' + (err.message || String(err)));
      return { ok: false, error: err.message };
    } finally {
      if (runBtn) runBtn.disabled = false;
    }
  }

  async function renderPreviewList(jobId) {
    const host = el('oaoDiscoveryCandidateList');
    if (!host) return;
    const token = adminToken();
    if (!token) {
      host.innerHTML = '<p class="oao-discovery-hint">候选详情与批准请在 <a href="admin/index.html" target="_blank" rel="noopener">管理面板</a> 登录后操作。普通用户只能使用已审核通过的正式数据。</p>';
      return;
    }
    try {
      const res = await fetch(workerBase() + '/admin/api/discovery/candidates?jobId=' + encodeURIComponent(jobId || '') + '&status=WAITING_REVIEW', {
        headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'list_failed');
      const rows = data.candidates || [];
      if (!rows.length) {
        host.innerHTML = '<p class="oao-discovery-hint">本轮无待审核候选（可能全部 UNCHANGED 或通道未返回有效站点）。</p>';
        return;
      }
      host.innerHTML = rows.slice(0, 12).map((c) => {
        const badge = c.matchStatus === 'UPDATE' ? 'UPDATE' : 'NEW';
        const name = escapeHtml(c.ensName || c.domain || c.url || c.id);
        const cat = escapeHtml(c.category || 'Other');
        const reason = escapeHtml((c.discoverReason || '').slice(0, 100));
        return (
          '<article class="oao-discovery-card">' +
          '<header><strong>' + name + '</strong><span class="oao-discovery-badge">' + badge + '</span></header>' +
          '<p>' + escapeHtml(c.sourceType || '') + ' · ' + cat + '</p>' +
          (reason ? '<p class="oao-discovery-reason">' + reason + '</p>' : '') +
          '<footer>' +
          '<button type="button" data-disc-approve="' + escapeHtml(c.id) + '">批准</button>' +
          '<button type="button" class="is-ghost" data-disc-reject="' + escapeHtml(c.id) + '">拒绝</button>' +
          '</footer></article>'
        );
      }).join('');
    } catch (err) {
      host.innerHTML = '<p class="oao-discovery-hint">无法加载候选：' + escapeHtml(err.message || String(err)) + '</p>';
    }
  }

  function escapeHtml(s) {
    return String(s || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  async function approve(id) {
    const token = adminToken();
    if (!token) {
      alert('请先在管理面板登录管理员账号');
      return;
    }
    if (!confirm('确认批准并写入 Google 正式数据？写入后会再次读回校验。')) return;
    const res = await fetch(workerBase() + '/admin/api/discovery/candidates/' + encodeURIComponent(id) + '/approve', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: '{}',
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      alert('批准失败：' + (data.message || data.error || res.status) +
        (data.error === 'sheet_write_not_configured' ? '\n请配置 GOOGLE_SHEET_APPEND_URL / SECRET' : ''));
      return;
    }
    alert('已批准并校验写入成功');
    const jobId = el('oaoDiscoveryJobId')?.textContent;
    if (jobId && jobId !== '—') await renderPreviewList(jobId);
  }

  async function reject(id) {
    const token = adminToken();
    if (!token) {
      alert('请先在管理面板登录管理员账号');
      return;
    }
    const res = await fetch(workerBase() + '/admin/api/discovery/candidates/' + encodeURIComponent(id) + '/reject', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'rejected_from_ai_panel' }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      alert('拒绝失败：' + (data.message || data.error || res.status));
      return;
    }
    const jobId = el('oaoDiscoveryJobId')?.textContent;
    if (jobId && jobId !== '—') await renderPreviewList(jobId);
  }

  function bind() {
    const root = el('oaoDiscoveryPanel');
    if (!root || root.dataset.bound === '1') return;
    root.dataset.bound = '1';

    el('oaoDiscoveryRunBtn')?.addEventListener('click', () => runDiscovery({ fast: false }));
    el('oaoDiscoveryOpenAdmin')?.addEventListener('click', () => {
      global.open('admin/index.html#discovery', '_blank', 'noopener');
    });
    el('oaoDiscoveryOpenDirectory')?.addEventListener('click', () => {
      if (typeof global.showPage === 'function') global.showPage('pageNav');
      else location.hash = '#nav';
    });

    root.addEventListener('click', (ev) => {
      const approveId = ev.target?.getAttribute?.('data-disc-approve');
      const rejectId = ev.target?.getAttribute?.('data-disc-reject');
      if (approveId) approve(approveId);
      if (rejectId) reject(rejectId);
    });

    renderPhases('DISCOVERY_STARTED');
    const adminHint = el('oaoDiscoveryAdminHint');
    if (adminHint) {
      adminHint.textContent = adminToken()
        ? '已检测到管理面板 JWT，可在本页批准/拒绝。'
        : (isMainSiteAdmin()
          ? '主站测试管理员会话无法直接写 Worker。请打开管理面板登录以获得审核权限。'
          : '普通用户可启动发现；批准写入仅管理员可操作。');
    }
  }

  function mountInto(host) {
    if (!host) return;
    const panel = el('oaoDiscoveryPanel');
    if (!panel) return;
    if (panel.parentElement !== host) {
      host.appendChild(panel);
      panel.hidden = false;
      panel.classList.remove('hidden');
    }
    bind();
  }

  global.OAODiscoveryUI = {
    bind,
    mountInto,
    runDiscovery,
    renderPhases,
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bind);
  } else {
    bind();
  }
})(typeof window !== 'undefined' ? window : globalThis);
