// miniapp_preview/src/app_update.js
// "Обновить приложение": corner badge in the Garage plus a dialog.
//
// direct build  -> in-app APK installer (self-update, SHA-256 verified natively)
// store build   -> the APK file itself; Android's installer asks "Install?"
// browser / TG  -> the same file link
//
// The link points at the asset, never at the release page: a page asks the
// player to choose between two builds, and this is meant to be one tap.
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

let RELEASE = null, INSTALLED = '', CAN_SELF_INSTALL = false, CAN_INSTALL_APK = false, DEBUG_BUILD = false;
// A late check can resolve after the page/WebView is gone (the Android app is
// closing). Returning null instead of throwing keeps that a no-op rather than
// an unhandled rejection.
const el = id => (typeof document !== 'undefined' && document ? document.getElementById(id) : null);

// The Web-OTA badge itself is the source of truth: cloud_api.js unhides it
// only when a downloaded build is pending. Asking the bridge on top of that
// keeps older builds working and survives a late __RAID_ANDROID_OTA_READY__
// push, which a boot-time snapshot would miss.
function WEB_BUILD_READY() {
  if (el('android-ota-banner')?.hidden === false) return true;
  try {
    return JSON.parse(window.RaidAndroid?.getOtaStatusJson?.() || 'null')?.ready === true;
  } catch (ignored) { return false; }
}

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

// Its own element on purpose: applyAndroidOtaState() drives #android-ota-banner
// for downloaded web bundles and hides it whenever no bundle is pending. Sharing
// one element meant the APK banner was wiped by that call every time.
function setBanner(version) {
  const banner = el('android-apk-banner');
  if (!banner) return;
  const text = el('android-apk-text');
  if (text && version) text.textContent = version;
  banner.hidden = !version;
}

export function openAppUpdateDialog() {
  if (!RELEASE) return false;
  const body = el('app-update-body');
  if (body) body.textContent = `${INSTALLED || '—'} → ${RELEASE.version}`;
  const dialog = el('app-update-modal');
  if (!dialog) return false;
  // .menu-modal becomes visible and clickable only with .show: without it the
  // element stays at opacity:0 / pointer-events:none, so the dialog was in the
  // DOM but could neither be seen nor tapped. `hidden` alone is not enough.
  dialog.hidden = false;
  dialog.classList.add('show');
  el('app-update-go')?.focus?.();
  return true;
}

function closeAppUpdateDialog() {
  const dialog = el('app-update-modal');
  if (!dialog) return;
  dialog.classList.remove('show');
  dialog.hidden = true;
}

function startUpdate() {
  const bridge = window.RaidAndroid;
  // The file first: a page makes the player pick between two APKs, while a
  // direct asset link lands in the browser's normal download and Android's
  // "Install?" prompt right after it.
  const url = RELEASE?.download_url || RELEASE?.release_url || '';
  closeAppUpdateDialog();
  // Modern builds (code 123+) download the APK themselves: the native side
  // verifies SHA-256 and starts the install, the store flavor handing the file
  // to Android's own installer. No page, no browser — the file lands where they
  // tapped. An older store build has no installer at all, so it takes the page
  // path below and lets the browser do the job.
  if (IS_ANDROID() && CAN_INSTALL_APK && bridge?.prepareApkUpdate?.(RELEASE.version,
    RELEASE.download_url, RELEASE.filename, RELEASE.sums_url) && bridge?.installApkUpdate) {
    bridge.installApkUpdate();
    return;
  }
  // Browser / Telegram / a store build without an installer: hand the link out.
  // Inside the app window.open() can never work — the WebView has no second
  // window (no supportMultipleWindows, no onCreateWindow), so the tap vanished
  // without a trace. openExternalUrl() exists in 1.2.2 and reaches the browser.
  if (!url) return;
  if (IS_ANDROID() && bridge?.openExternalUrl) bridge.openExternalUrl(url);
  else if (window.Telegram?.WebApp?.openLink) window.Telegram.WebApp.openLink(url);
  else window.open(url, '_blank', 'noopener');
}

export function initAppUpdate() {
  try {
    const native = JSON.parse(window.RaidAndroid?.getOtaStatusJson?.() || 'null');
    // 1.2.2 reports {ready, build, apkUpdate, apkVersion} without a version at
    // all, so the check below compared the release against nothing and could
    // never offer an update. getAppVersion() exists in that build and answers
    // 1.2.2 — fall back to it before giving up.
    let version = String(native?.versionName || '');
    if (!version) {
      try { version = String(window.RaidAndroid?.getAppVersion?.() || ''); } catch (ignored) {}
    }
    INSTALLED = version;
    // Stable release APKs have a different application id from debug builds
    // (.debug suffix). Never offer one as an update to a debug install; older
    // bridges identify debug builds via the version-name suffix.
    DEBUG_BUILD = native?.debugBuild === true || /(?:^|-)debug(?:-|$)/i.test(version);
    CAN_SELF_INSTALL = native?.selfUpdate === true;
    // Say yes only when the native side really has an in-place installer.
    // 1.2.2 has an empty one, so it takes the download link instead.
    CAN_INSTALL_APK = native?.canInstallApk === true;
  } catch (ignored) {}
  el('android-apk-apply-btn')?.addEventListener('click', openAppUpdateDialog);
  // The Web-OTA badge still needs its own handler. Splitting the two banners
  // (so the APK offer stops being wiped) briefly left this button inert: a
  // downloaded build showed up, but tapping "Обновить" did nothing.
  el('android-ota-apply-btn')?.addEventListener('click', () => {
    // The Web-OTA badge always means "a build is already downloaded here".
    // Its button must promote that build. It used to fall through to the APK
    // dialog whenever the API also had a newer APK, so the tap opened a window
    // about a different update and the downloaded build stayed unapplied.
    if (WEB_BUILD_READY()) { window.RaidAndroid?.applyOtaUpdate?.(); return; }
    if (RELEASE) openAppUpdateDialog();
  });
  el('app-update-go')?.addEventListener('click', startUpdate);
  for (const id of ['app-update-later', 'app-update-close']) el(id)?.addEventListener('click', closeAppUpdateDialog);
  el('app-update-modal')?.addEventListener('click', event => {
    if (event.target === el('app-update-modal')) closeAppUpdateDialog();
  });
  // Debug builds use a different package id and have no public debug-release
  // channel. A stable APK would install as a separate app, not update this one.
  // Suppress the stable offer until a matching debug artifact is available.
  if (DEBUG_BUILD) setBanner('');
  else void checkForUpdate();
}

async function checkForUpdate() {
  const info = await fetchRelease();
  if (typeof document === 'undefined' || !document) return null;
  const fresh = info?.update_available === true;
  RELEASE = fresh ? {
    version: String(info.version || ''),
    filename: String(info.filename || ''),
    sums_url: String(info.sums_url || ''),
    download_url: String(info.download_url || ''),
    release_url: String(info.release_url || ''),
  } : null;
  setBanner(RELEASE?.version || '');
  return RELEASE;
}
