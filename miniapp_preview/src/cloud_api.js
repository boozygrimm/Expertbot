// miniapp_preview/src/cloud_api.js
// Modular ES source for RAID: Магия стали (bundled via esbuild).
import { profileStorage } from './profile_visuals.js';
import { isEn, langLocale, tData, tx } from './i18n.js';
import { CLASSES, CLASS_BY_ID, CLASS_CONFIG_KEY, CLASS_HEAD_ART, CLASS_LEVELS_KEY, RETUNE_DRAFT, SKILL_BY_ID, classConfigs, classLevels, normaliseClassConfig, raidModuleIcon, set_classConfigs, set_classLevels } from './config_data.js';
import { HISTORY_FOCUS, HISTORY_METRIC_ICONS, HISTORY_OPEN, RUN_HISTORY_KEY, S, decodeRunHistory, el, emptyRunHistory, formatHistoryDate, readRunHistory, renderAchievements, set_HISTORY_FOCUS, set_HISTORY_OPEN, syncHistoryControlsUi } from './state_storage.js';
import { flash } from './skills_flow.js';
import { classEditor, pickerOpen, readTrophyRemaining, showClassPicker } from './modals_garage.js';
import { closeGameSettings } from './init_onboarding.js';
// --- Cloud Profile Sync & Global Leaderboard (Open Beta) -------------------
export const CLOUD_API_DEFAULT = 'https://expertbot-mgiw.onrender.com';
export const CLOUD_QUEUE_KEY = 'raid:cloudQueue';
export const CLOUD_LEADERBOARD_TTL_MS = 30_000;
export let CLOUD_SYNC_TIMER = null;
export let CLOUD_INITIAL_SYNCED = false;
export let CLOUD_IN_FLIGHT = false;
export let CLOUD_STATUS_TEXT = '';
export const LEADERBOARD_CACHE = new Map();
export let LEADERBOARD_REQ_SEQ = 0;

export function resolveCloudApiUrl() {
  try {
    const params = typeof URLSearchParams === 'function' ? new URLSearchParams(window.location?.search || '') : null;
    const raw = (params?.get('api') || '').trim();
    if (raw === 'off' || raw === '0' || raw === 'none') return '';
    if (raw && /^https?:\/\/[a-z0-9.-]+(?::\d+)?(?:\/[^\s?#]*)?$/i.test(raw)) return raw.replace(/\/+$/, '');
    if (window.location?.hostname === 'raid.test') return '';
    return CLOUD_API_DEFAULT;
  } catch (e) { return ''; }
}
export function getTelegramInitData() {
  try {
    const raw = window.Telegram?.WebApp?.initData;
    return typeof raw === 'string' && raw.trim() ? raw.trim() : '';
  } catch (e) { return ''; }
}
export function escapeCloudHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}
export function readCloudQueue() {
  try {
    const raw = profileStorage.getItem(CLOUD_QUEUE_KEY);
    if (!raw) return { pendingRuns: [], backfilled: false, profileDirty: false };
    const parsed = JSON.parse(raw);
    return {
      pendingRuns: Array.isArray(parsed?.pendingRuns) ? parsed.pendingRuns.slice(0, 60) : [],
      backfilled: !!parsed?.backfilled,
      profileDirty: !!parsed?.profileDirty,
    };
  } catch (e) { return { pendingRuns: [], backfilled: false, profileDirty: false }; }
}
export function writeCloudQueue(queue) {
  try {
    profileStorage.setItem(CLOUD_QUEUE_KEY, JSON.stringify({
      pendingRuns: Array.isArray(queue.pendingRuns) ? queue.pendingRuns.slice(-60) : [],
      backfilled: !!queue.backfilled,
      profileDirty: !!queue.profileDirty,
    }));
  } catch (e) {}
}
export async function cloudFetchJson(path, { method = 'GET', body = null, authRequired = false } = {}) {
  const base = resolveCloudApiUrl();
  if (!base || typeof fetch !== 'function') return { ok: false, error: 'disabled' };
  const initData = getTelegramInitData();
  if (authRequired && !initData) return { ok: false, error: 'no_auth' };
  const headers = { Accept: 'application/json' };
  if (initData) headers.Authorization = 'tma ' + initData;
  if (body !== null) headers['Content-Type'] = 'application/json';
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 9000) : null;
  try {
    const resp = await fetch(base + path, {
      method,
      headers,
      body: body !== null ? JSON.stringify(body) : undefined,
      signal: controller?.signal,
    });
    const json = await resp.json().catch(() => null);
    if (!resp.ok || !json || json.ok === false) {
      return { ok: false, status: resp.status, error: json?.error || `http_${resp.status}` };
    }
    return json;
  } catch (e) {
    return { ok: false, error: 'network' };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
export function buildCloudRunPayload(record) {
  if (!record || typeof record !== 'object' || !record.id) return null;
  return {
    history_id: String(record.id),
    category: Number(record.type) || 0,
    class_id: String(record.classId || 'adventurer'),
    difficulty: Number(record.difficulty) || 0,
    score: Math.max(0, Math.trunc(Number(record.score) || 0)),
    turn: Math.max(1, Math.trunc(Number(record.turn) || 1)),
    kills: Math.max(0, Math.trunc(Number(record.kills) || 0)),
    xp: Math.max(0, Math.trunc(Number(record.xp) || 0)),
    gold: Math.max(0, Math.trunc(Number(record.gold) || 0)),
    upgrade: Math.max(0, Math.trunc(Number(record.upgrade) || 0)),
    won: !!record.won,
    skills: Array.isArray(record.skills) ? record.skills.slice(0, 8) : [],
    pretzel: record.pretzel || null,
    finished_at: Number(record.finishedAt) || Date.now(),
  };
}
export function buildCloudProfileSnapshot(includeBackfill) {
  const stored = readRunHistory();
  const data = stored?.data || emptyRunHistory();
  const backfillRuns = [];
  if (includeBackfill) {
    const seen = new Set();
    for (const bucket of data.records || []) {
      for (const row of bucket || []) {
        if (!row?.id || seen.has(row.id)) continue;
        seen.add(row.id);
        const payload = buildCloudRunPayload(row);
        if (payload) backfillRuns.push(payload);
      }
    }
  }
  const payload = {
    class_levels: { ...classLevels },
    class_configs: { ...classConfigs },
    trophy_remaining: readTrophyRemaining(),
    achievements_progress: { ...(data.achievements?.progress || {}) },
    classes_stats: data.classes || {},
    client_updated_at: Date.now(),
  };
  if (backfillRuns.length) payload.backfill_runs = backfillRuns.slice(0, 60);
  return payload;
}
export function mergeCloudProfileIntoLocal(profile) {
  if (!profile || typeof profile !== 'object') return false;
  let changed = false;
  if (profile.class_levels && typeof profile.class_levels === 'object') {
    const nextLevels = { ...classLevels };
    for (const cls of CLASSES) {
      const remoteLv = Math.max(0, Math.min(10, Math.trunc(Number(profile.class_levels[cls.id]) || 0)));
      const localLv = nextLevels[cls.id] || (cls.id === 'adventurer' ? 1 : 0);
      if (remoteLv > localLv) { nextLevels[cls.id] = remoteLv; changed = true; }
    }
    if (changed) {
      set_classLevels(nextLevels);
      try { profileStorage.setItem(CLASS_LEVELS_KEY, JSON.stringify(classLevels)); } catch (e) {}
    }
  }
  if (profile.class_configs && typeof profile.class_configs === 'object') {
    let cfgChanged = false;
    const nextConfigs = { ...classConfigs };
    for (const cls of CLASSES) {
      if (!Object.hasOwn(nextConfigs, cls.id) && Object.hasOwn(profile.class_configs, cls.id)) {
        nextConfigs[cls.id] = normaliseClassConfig(cls.id, profile.class_configs[cls.id]);
        cfgChanged = true;
      }
    }
    if (cfgChanged) {
      set_classConfigs(nextConfigs);
      try { profileStorage.setItem(CLASS_CONFIG_KEY, JSON.stringify({ version: 1, classes: classConfigs })); } catch (e) {}
      changed = true;
    }
  }
  const remoteTrophy = Math.max(0, Math.min(30, Math.trunc(Number(profile.trophy_remaining) || 0)));
  if (readTrophyRemaining() === 0 && remoteTrophy > 0) {
    try { profileStorage.setItem('raid:trophyRemaining', String(remoteTrophy)); } catch (e) {}
    changed = true;
  }
  const stored = readRunHistory();
  if (stored?.data) {
    let histChanged = false;
    const data = stored.data;
    if (profile.achievements_progress && typeof profile.achievements_progress === 'object') {
      for (const [k, rawVal] of Object.entries(profile.achievements_progress)) {
        const id = Number(k);
        const val = Math.max(0, Math.trunc(Number(rawVal) || 0));
        if (Number.isInteger(id) && id >= 1 && id <= 77 && val > (data.achievements.progress[id] || 0)) {
          data.achievements.progress[id] = val;
          histChanged = true;
        }
      }
    }
    if (profile.classes_stats && typeof profile.classes_stats === 'object') {
      for (const cls of CLASSES) {
        const remote = profile.classes_stats[cls.id];
        const local = data.classes[cls.id];
        if (!remote || !local) continue;
        const rg = Math.max(0, Math.trunc(Number(remote.games) || 0));
        const rk = Math.max(0, Math.trunc(Number(remote.kills) || 0));
        if (rg > local.games) { local.games = rg; histChanged = true; }
        if (rk > local.kills) { local.kills = rk; histChanged = true; }
        if (Array.isArray(remote.best)) {
          for (let i = 0; i < 3; i++) {
            const rb = Math.max(0, Math.trunc(Number(remote.best[i]) || 0));
            if (rb > local.best[i]) { local.best[i] = rb; histChanged = true; }
          }
        }
      }
    }
    if (histChanged) {
      data.revision = (data.revision || 0) + 1;
      try {
        const raw = JSON.stringify(data);
        decodeRunHistory(raw);
        profileStorage.setItem(RUN_HISTORY_KEY, raw);
        changed = true;
      } catch (e) {}
    }
  }
  if (changed) {
    if (HISTORY_OPEN) renderRunHistory();
    else if (pickerOpen && !classEditor) showClassPicker();
  }
  return changed;
}
export function enqueueCloudRun(record) {
  const payload = buildCloudRunPayload(record);
  if (!payload) return;
  const queue = readCloudQueue();
  if (!queue.pendingRuns.some(item => item.history_id === payload.history_id)) {
    queue.pendingRuns.push(payload);
    writeCloudQueue(queue);
  }
  if (resolveCloudApiUrl() && getTelegramInitData()) {
    void flushCloudQueue();
  }
}
export async function flushCloudQueue() {
  if (CLOUD_IN_FLIGHT) return false;
  if (!resolveCloudApiUrl() || !getTelegramInitData()) return false;
  CLOUD_IN_FLIGHT = true;
  try {
    const queue = readCloudQueue();
    const remaining = [];
    for (const item of queue.pendingRuns) {
      const res = await cloudFetchJson('/api/raid/runs', { method: 'POST', body: item, authRequired: true });
      if (!res.ok) {
        if (res.status && res.status >= 400 && res.status < 500 && res.status !== 429) continue;
        remaining.push(item);
      } else {
        LEADERBOARD_CACHE.delete(item.category);
      }
    }
    queue.pendingRuns = remaining;
    writeCloudQueue(queue);
    return remaining.length === 0;
  } finally {
    CLOUD_IN_FLIGHT = false;
  }
}
export async function syncCloudProfileNow({ forceBackfill = false } = {}) {
  if (!resolveCloudApiUrl() || !getTelegramInitData()) return null;
  const queue = readCloudQueue();
  const needBackfill = forceBackfill || !queue.backfilled;
  const snapshot = buildCloudProfileSnapshot(needBackfill);
  const res = await cloudFetchJson('/api/raid/profile/sync', {
    method: 'POST',
    body: snapshot,
    authRequired: true,
  });
  if (!res.ok) {
    queue.profileDirty = true;
    writeCloudQueue(queue);
    CLOUD_STATUS_TEXT = tx('Облако временно недоступно — прогресс сохранён локально и синхронизируется позже.', 'cloudOffline');
    return null;
  }
  CLOUD_INITIAL_SYNCED = true;
  queue.backfilled = true;
  queue.profileDirty = false;
  writeCloudQueue(queue);
  if (res.profile) mergeCloudProfileIntoLocal(res.profile);
  if (res.backfill_imported > 0) LEADERBOARD_CACHE.clear();
  CLOUD_STATUS_TEXT = tx('Облако синхронизировано.', 'cloudSynced');
  await flushCloudQueue();
  return res;
}
export function scheduleCloudProfileSync(delayMs = 2500) {
  if (!resolveCloudApiUrl() || !getTelegramInitData()) return;
  const queue = readCloudQueue();
  queue.profileDirty = true;
  writeCloudQueue(queue);
  if (CLOUD_SYNC_TIMER) clearTimeout(CLOUD_SYNC_TIMER);
  CLOUD_SYNC_TIMER = setTimeout(() => {
    CLOUD_SYNC_TIMER = null;
    void syncCloudProfileNow();
  }, delayMs);
}
export function scheduleCloudInitialSync() {
  if (CLOUD_INITIAL_SYNCED || !resolveCloudApiUrl() || !getTelegramInitData()) return;
  void syncCloudProfileNow();
}
export async function fetchLeaderboard(category, { force = false } = {}) {
  const cat = Math.max(0, Math.min(5, Number(category) || 0));
  const cached = LEADERBOARD_CACHE.get(cat);
  if (!force && cached && (Date.now() - cached.fetchedAt) < CLOUD_LEADERBOARD_TTL_MS) {
    return cached.data;
  }
  const res = await cloudFetchJson(`/api/raid/leaderboard?category=${cat}&limit=50`, { method: 'GET', authRequired: false });
  if (res.ok) {
    LEADERBOARD_CACHE.set(cat, { data: res, fetchedAt: Date.now() });
    return res;
  }
  return res;
}
export function renderLeaderboardPayload(body, cat, data) {
  if (!body) return;
  body.innerHTML = '';
  const bar = document.createElement('div');
  bar.className = 'lb-header-bar';
  const total = Number(data?.total_players || 0);
  bar.innerHTML = `<span>${tx('Игроков в категории: <strong>{total}</strong>', 'lbPlayersInCat', { total })}</span><button class="lb-refresh-btn" type="button" id="lb-refresh-btn">${tx('Обновить', 'lbRefresh')}</button>`;
  body.appendChild(bar);
  bar.querySelector('#lb-refresh-btn')?.addEventListener('click', () => {
    renderLeaderboardSection(body, cat, { force: true });
  });

  const loc = langLocale();
  const ptsWord = tx('очк.', 'lbPts');
  const diffShort = tData(['Лёгкий', 'Норма', 'Сложный', 'Кошмар'], 'diffShortNames');
  if (data?.me) {
    const me = data.me;
    const cls = CLASS_BY_ID[me.class_id] || CLASS_BY_ID.adventurer;
    const banner = document.createElement('div');
    banner.className = 'lb-me-banner';
    banner.innerHTML = `<span>${tx('Твоё место: <strong>#{rank}</strong> <small>из {total}</small>', 'lbYourRank', { rank: me.rank, total })}</span><span><strong>${Number(me.score || 0).toLocaleString(loc)}</strong> ${ptsWord} · <small>${escapeCloudHtml(cls.name)}</small></span>`;
    body.appendChild(banner);
  }

  const entries = Array.isArray(data?.entries) ? data.entries : [];
  if (!entries.length) {
    const empty = document.createElement('div');
    empty.className = 'history-empty';
    empty.innerHTML = `<span class="history-empty-ico" aria-hidden="true">🌍</span><p>${tx('В этой категории пока нет рекордов.<br>Заверши забег в Telegram — и займи первую строчку!', 'lbEmpty')}</p>`;
    body.appendChild(empty);
    return;
  }

  entries.forEach(entry => {
    const card = document.createElement('article');
    const rank = Number(entry.rank || 0);
    const cls = CLASS_BY_ID[entry.class_id] || CLASS_BY_ID.adventurer;
    const headSrc = CLASS_HEAD_ART[entry.class_id] || CLASS_HEAD_ART.adventurer;
    const rankClass = rank >= 1 && rank <= 3 ? ` rank-${rank}` : '';
    const diffTag = cat > 3 ? ` · ${diffShort[entry.difficulty] || ''}` : '';
    const badges = [
      entry.is_me ? `<span class="lb-you-tag">${tx('Ты', 'lbYou')}</span>` : '',
      entry.won ? `<span class="hr-tag hr-tag-win">${tx('Победа', 'lbWin')}</span>` : '',
    ].filter(Boolean).join('');
    card.className = 'history-record history-run-card lb-row' + (entry.is_me ? ' is-me' : '');
    card.dataset.rank = String(rank);
    card.innerHTML = `
      <div class="hr-top">
        <span class="hr-rank${rankClass}">${rank}</span>
        <img class="hr-mech-img" src="${headSrc}" alt="" loading="lazy">
        <div class="hr-title-col">
          <div class="hr-name-row"><h4>${escapeCloudHtml(entry.display_name || tx('Пилот', 'lbDefaultPilot'))}</h4>${badges}</div>
          <div class="hr-meta">${tx('{cls} · Ход {turn}{diff}', 'lbMetaTurn', { cls: escapeCloudHtml(cls.name), turn: Number(entry.turn || 1), diff: diffTag })}</div>
        </div>
        <div class="hr-score"><strong>${Number(entry.score || 0).toLocaleString(loc)}</strong><span>${ptsWord}</span></div>
      </div>`;
    body.appendChild(card);
  });
}
export function renderLeaderboardSection(body, cat, { force = false } = {}) {
  if (!body) return;
  if (!resolveCloudApiUrl()) {
    body.innerHTML = `<div class="lb-state"><p>${tx('Общий рейтинг доступен при запуске в Telegram с подключением к серверу.', 'lbNeedTelegram')}</p></div>`;
    return;
  }
  const cached = !force ? LEADERBOARD_CACHE.get(cat) : null;
  if (cached && (Date.now() - cached.fetchedAt) < CLOUD_LEADERBOARD_TTL_MS) {
    renderLeaderboardPayload(body, cat, cached.data);
    return;
  }
  body.innerHTML = `<div class="lb-state"><p>${tx('Загружаем общий рейтинг…', 'lbLoading')}</p></div>`;
  const reqId = ++LEADERBOARD_REQ_SEQ;
  void fetchLeaderboard(cat, { force }).then(res => {
    if (reqId !== LEADERBOARD_REQ_SEQ) return;
    if (!HISTORY_OPEN || el('history-section')?.value !== 'leaderboard') return;
    if (res && res.ok) {
      renderLeaderboardPayload(body, cat, res);
    } else {
      body.innerHTML = `<div class="lb-state"><p>${tx('Не удалось загрузить общий рейтинг. Проверь подключение к сети.', 'lbLoadError')}</p><button class="lb-refresh-btn" type="button" id="lb-retry-btn">${tx('Повторить', 'lbRetry')}</button></div>`;
      body.querySelector('#lb-retry-btn')?.addEventListener('click', () => {
        renderLeaderboardSection(body, cat, { force: true });
      });
    }
  });
}

export function renderRunHistory() {
  const body = el('history-body'), typeSelect = el('history-type'), section = el('history-section');
  if (!body || !typeSelect || !section) return;
  body.innerHTML = ''; body.scrollTop = 0;
  typeSelect.parentElement.hidden = section.value !== 'records' && section.value !== 'leaderboard';
  const achievementFilter = el('achievement-filter');
  if (achievementFilter) achievementFilter.parentElement.hidden = section.value !== 'achievements';
  syncHistoryControlsUi();
  if (section.value === 'leaderboard') {
    const type = Math.max(0, Math.min(5, Number(typeSelect.value) || 0));
    renderLeaderboardSection(body, type);
    return;
  }
  const stored = readRunHistory();
  if (!stored) return;
  const data = stored.data;
  const loc = langLocale();
  const ptsWord = tx('очк.', 'lbPts');
  const diffShort = tData(['Лёгкий', 'Норма', 'Сложный', 'Кошмар'], 'diffShortNames');
  if (section.value === 'achievements') { renderAchievements(body, data.achievements.progress); }
  else if (section.value === 'classes') {
    for (const cls of CLASSES) {
      const stats = data.classes[cls.id], card = document.createElement('article');
      card.className = 'history-record history-mech-card'; card.dataset.classId = cls.id;
      const headSrc = CLASS_HEAD_ART[cls.id] || CLASS_HEAD_ART.adventurer;
      card.innerHTML = `
        <img class="hr-mech-img hr-mech-img-lg" src="${headSrc}" alt="" loading="lazy">
        <div class="hm-main">
          <h4>${cls.name}</h4>
          <div class="hm-sub">
            <span class="hr-pill">${HISTORY_METRIC_ICONS.runs}<span>${stats.games}</span></span>
            <span class="hr-pill">${HISTORY_METRIC_ICONS.sword}<span>${stats.kills}</span></span>
          </div>
        </div>
        <dl class="history-bests">
          <div><dt>${tx('Норма', 'histNorm')}</dt><dd>${stats.best[0].toLocaleString(loc)}</dd></div>
          <div><dt>${tx('Сложный', 'histHard')}</dt><dd>${stats.best[1].toLocaleString(loc)}</dd></div>
          <div><dt>${tx('Кошмар', 'histNightmare')}</dt><dd>${stats.best[2].toLocaleString(loc)}</dd></div>
        </dl>`;
      body.appendChild(card);
    }
  } else {
    const type = Math.max(0, Math.min(5, Number(typeSelect.value) || 0)), rows = data.records[type];
    if (!rows.length) {
      const empty = document.createElement('div'); empty.className = 'history-empty';
      empty.innerHTML = `<span class="history-empty-ico" aria-hidden="true">🏆</span><p>${tx('В этой категории пока нет рекордов.<br>Заверши забег, и он появится здесь!', 'histEmpty')}</p>`;
      body.appendChild(empty);
    }
    rows.forEach((row, i) => {
      const card = document.createElement('article'), cls = CLASS_BY_ID[row.classId];
      const isLatest = data.last?.id === row.id;
      card.className = 'history-record history-run-card' + (isLatest ? ' latest' : '');
      card.dataset.recordId = row.id;
      const headSrc = CLASS_HEAD_ART[row.classId] || CLASS_HEAD_ART.adventurer;
      const rankClass = i < 3 ? ` rank-${i + 1}` : '';
      const diffTag = type > 3 ? ` · ${diffShort[row.difficulty] || ''}` : '';
      const badges = [
        row.won ? `<span class="hr-tag hr-tag-win">${tx('Победа', 'lbWin')}</span>` : '',
        isLatest ? `<span class="hr-tag hr-tag-new">${tx('Новый', 'lbNew')}</span>` : '',
      ].filter(Boolean).join('');
      const stats = row.pretzel;
      const avgStr = stats ? (isEn() ? (stats.avgTimes10 / 10).toFixed(1) : (stats.avgTimes10 / 10).toFixed(1).replace('.', ',')) : '';
      const metricsHtml = type === 5
        ? (stats
          ? `<span class="hr-pill">${HISTORY_METRIC_ICONS.cross}<span>${tx('ср. {avg}', 'histPretzelAvg', { avg: avgStr })}</span></span><span class="hr-pill"><span>${tx('макс. {max}', 'histPretzelMax', { max: stats.maxCross })}</span></span><span class="hr-pill"><span>${tx('цепей {n}', 'histPretzelChains', { n: stats.scoringChains })}</span></span>`
          : `<span class="hr-pill"><span>${tx('Нет данных пересечений', 'histPretzelNoData')}</span></span>`)
        : `<span class="hr-pill" title="${tx('Опыт', 'histXpTitle')}">${HISTORY_METRIC_ICONS.xp}<span>${row.xp}</span></span><span class="hr-pill" title="${tx('Золото', 'histGoldTitle')}">${HISTORY_METRIC_ICONS.gp}<span>${row.gold}</span></span><span class="hr-pill" title="${tx('Апгрейд', 'histUpTitle')}">${HISTORY_METRIC_ICONS.up}<span>${row.upgrade}</span></span>${type === 4 ? '<span class="hr-pill hr-pill-dim">÷4</span>' : ''}`;
      const skillsHtml = row.skills.length
        ? `<div class="hr-skills">${row.skills.map(skill => {
            const sk = SKILL_BY_ID[skill.id];
            return `<span class="hr-skill-chip">${raidModuleIcon(skill.id)}<span class="hr-skill-name">${sk ? sk.name : skill.id}</span><b class="hr-skill-lv">${tx('ур.{lv}', 'histSkillLv', { lv: skill.level })}</b></span>`;
          }).join('')}</div>`
        : '';
      card.innerHTML = `
        <div class="hr-top">
          <span class="hr-rank${rankClass}">${i + 1}</span>
          <img class="hr-mech-img" src="${headSrc}" alt="" loading="lazy">
          <div class="hr-title-col">
            <div class="hr-name-row"><h4>${cls.name}</h4>${badges}</div>
            <div class="hr-meta">${tx('Ход {turn} · {date}{diff}', 'histTurnMeta', { turn: row.turn, date: formatHistoryDate(row.finishedAt), diff: diffTag })}</div>
          </div>
          <div class="hr-score"><strong>${row.score.toLocaleString(loc)}</strong><span>${ptsWord}</span></div>
        </div>
        <div class="hr-metrics">${metricsHtml}</div>
        ${skillsHtml}`;
      body.appendChild(card);
    });
  }
}
export function openRunHistory() {
  if (HISTORY_OPEN) return true;
  if (RETUNE_DRAFT) return false;
  if (S?.resolving || S?.pendingModal && S.pendingModal !== 'gameover') { flash(tx('Сначала заверши ход и выбор наград', 'finishTurnFirst')); return false; }
  const wrap = el('history-modal'); if (!wrap) return false;
  closeGameSettings(false);
  set_HISTORY_FOCUS(document.activeElement); set_HISTORY_OPEN(true);
  const rulesBox = el('history-rules-box'), infoBtn = el('history-info-btn');
  if (rulesBox) rulesBox.hidden = true;
  if (infoBtn) infoBtn.setAttribute('aria-expanded', 'false');
  renderRunHistory(); wrap.hidden = false; wrap.classList.add('show'); el('history-title')?.focus(); return true;
}
export function closeRunHistory() {
  set_HISTORY_OPEN(false);
  const wrap = el('history-modal'); if (wrap) { wrap.classList.remove('show'); wrap.hidden = true; }
  HISTORY_FOCUS?.focus(); set_HISTORY_FOCUS(null);
}

