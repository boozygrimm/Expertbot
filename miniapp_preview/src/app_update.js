// miniapp_preview/src/app_update.js
// "Обновить приложение": corner badge in the Garage plus a dialog.
//
// direct build  -> in-app APK installer (self-update, SHA-256 verified natively)
// store build   -> link to the release page; a store build never installs APKs
// browser / TG  -> the same link
//
// The version comes from our own API, which caches GitHub for 15 minutes: many
// players cost one request, and a GitHub rate limit cannot hide the update.
//
// No i18n import: this module only writes version numbers, and the dialog's
// static words live in the page where the i18n snapshot picks them up.


// Injected at boot: importing cloud_api here would pull the whole client graph
// into the bundle that already ships it (2 MiB budget).
let API_BASE = '';
let IS_ANDROID = () => false;
export function registerAppUpdateContext(context = {}) {
  if (typeof context.apiBase === 'string') API_BASE = context.apiBase.replace(/\/+$/, '');
  if (typeof context.isAndroid === 'function') IS_ANDROID = context.isAndroid;
}

let RELEASE = null, INSTALLED = '', CAN_SELF_INSTALL = false;
const el = id => document.getElementById(id);

async function fetchRelease() {
  // No API base means the page was told to stay offline (?api=off), so the
  // update check is intentionally silent: nothing to ask, nothing to show.
  if (!API_BASE) return null;
  const query = INSTALLED ? `?installed=${encodeURIComponent(INSTALLED)}` : '';
  try {
    const res = await fetch(`${API_BASE}/api/raid/android/release${query}`);
    const data = res.ok ? await res.json() : null;
    return data && data.ok === true ? data : null;
  } catch (ignored) { return null; }
}

function setBanner(version) {
  const banner = el('android-ota-banner');
  if (!banner) return;
  const text = el('android-ota-text');
  if (text && version) text.textContent = version;
  banner.hidden = !version;
}

export function openAppUpdateDialog() {
  if (!RELEASE) return false;
  const body = el('app-update-body');
  if (body) body.textContent = `${INSTALLED || '—'} → ${RELEASE.version}`;
  const dialog = el('app-update-modal');
  if (!dialog) return false;
  dialog.hidden = false;
  el('app-update-go')?.focus?.();
  return true;
}

function closeAppUpdateDialog() {
  const dialog = el('app-update-modal');
  if (dialog) dialog.hidden = true;
}

function startUpdate() {
  const bridge = window.RaidAndroid;
  const url = RELEASE?.release_url || RELEASE?.download_url || '';
  // Direct build: the native installer re-checks the version, downloads and
  // verifies SHA-256. Store builds and browsers get the page instead.
  if (CAN_SELF_INSTALL && bridge?.prepareApkUpdate?.(RELEASE.version, RELEASE.download_url,
    `${RELEASE.version}.apk`, null) && bridge?.installApkUpdate) {
    closeAppUpdateDialog();
    bridge.installApkUpdate();
    return;
  }
  closeAppUpdateDialog();
  if (!url) return;
  if (IS_ANDROID() && bridge?.openApkReleasePage) bridge.openApkReleasePage(url);
  else if (window.Telegram?.WebApp?.openLink) window.Telegram.WebApp.openLink(url);
  else window.open(url, '_blank', 'noopener');
}

export function initAppUpdate() {
  try {
    const native = JSON.parse(window.RaidAndroid?.getOtaStatusJson?.() || 'null');
    INSTALLED = String(native?.versionName || '');
    CAN_SELF_INSTALL = native?.selfUpdate === true;
  } catch (ignored) {}
  const bannerBtn = el('android-ota-apply-btn');
  // A downloaded Web-OTA bundle is promoted at once; anything else opens the dialog.
  bannerBtn?.addEventListener('click', () => (RELEASE ? openAppUpdateDialog() : window.RaidAndroid?.applyOtaUpdate?.()));
  el('app-update-go')?.addEventListener('click', startUpdate);
  for (const id of ['app-update-later', 'app-update-close']) el(id)?.addEventListener('click', closeAppUpdateDialog);
  el('app-update-modal')?.addEventListener('click', event => {
    if (event.target === el('app-update-modal')) closeAppUpdateDialog();
  });
  // One check per load; no storage marker (it would leak between accounts).
  void checkForUpdate();
}

async function checkForUpdate() {
  const info = await fetchRelease();
  const fresh = info?.update_available === true;
  RELEASE = fresh ? {
    version: String(info.version || ''),
    download_url: String(info.download_url || ''),
    release_url: String(info.release_url || ''),
  } : null;
  setBanner(RELEASE?.version || '');
  return RELEASE;
}
