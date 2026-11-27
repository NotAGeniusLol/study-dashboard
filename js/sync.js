// GitHub sync: data.json (and PROGRESS.md) in a private repo via the GitHub Contents API.
// The token lives only in this device's localStorage and is never part of the synced data.
import { getState, replaceState, subscribe, merge, canonical, sameData } from './store.js';
import { progressMarkdown } from './progress.js';

const CFG_KEY = 'sd-sync-v1';
const DIRTY_KEY = 'sd-dirty';
const API = 'https://api.github.com';

export function getConfig() {
  try {
    const c = JSON.parse(localStorage.getItem(CFG_KEY));
    return c && c.owner && c.repo && c.token ? c : null;
  } catch { return null; }
}
export function setConfig(c) {
  if (c) localStorage.setItem(CFG_KEY, JSON.stringify(c));
  else localStorage.removeItem(CFG_KEY);
  setStatus(c ? { state: 'idle', msg: '' } : { state: 'off', msg: '' });
}

let status = { state: 'off', at: Number(localStorage.getItem('sd-last-sync')) || null, msg: '' };
const statusListeners = new Set();
export function onStatus(fn) { statusListeners.add(fn); fn(status); return () => statusListeners.delete(fn); }
function setStatus(s) {
  status = { ...status, ...s };
  if (s.at) localStorage.setItem('sd-last-sync', String(s.at));
  statusListeners.forEach((fn) => fn(status));
}
export const isDirty = () => localStorage.getItem(DIRTY_KEY) === '1';
const setDirty = (v) => (v ? localStorage.setItem(DIRTY_KEY, '1') : localStorage.removeItem(DIRTY_KEY));

// ---- base64 <-> UTF-8 ----
function b64encode(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
function b64decode(b64) {
  const bin = atob(String(b64).replace(/\s/g, ''));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

const headers = (cfg, json) => ({
  Accept: 'application/vnd.github+json',
  Authorization: `Bearer ${cfg.token}`,
  'X-GitHub-Api-Version': '2022-11-28',
  ...(json ? { 'Content-Type': 'application/json' } : {}),
});
const repoUrl = (cfg) => `${API}/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}`;
const contentUrl = (cfg, path) => `${repoUrl(cfg)}/contents/${path.split('/').filter(Boolean).map(encodeURIComponent).join('/')}`;

async function apiError(res) {
  let msg = res.statusText;
  try { msg = (await res.json()).message || msg; } catch { /* ignore */ }
  const friendly = {
    401: 'GitHub rejected the token (401). It may have expired; make a new one.',
    403: 'GitHub refused access (403). Check the token has Contents: read and write on this repo.',
    404: 'Repo, branch or file not found (404). Check owner/repo/branch and that the token can see the repo.',
  }[res.status];
  const e = new Error(friendly || `GitHub ${res.status}: ${msg}`);
  e.status = res.status;
  e.detail = msg;
  return e;
}

async function getFile(cfg, path) {
  const res = await fetch(`${contentUrl(cfg, path)}?ref=${encodeURIComponent(cfg.branch)}&t=${Date.now()}`, { headers: headers(cfg), cache: 'no-store' });
  if (res.status === 404) return null;
  if (res.status === 409) return null; // GitHub: "Git Repository is empty" (no commits yet); the first PUT creates it
  if (!res.ok) throw await apiError(res);
  const j = await res.json();
  if (j.content == null || j.encoding !== 'base64') {
    // > 1 MB files come back without content; fetch the blob instead
    const blob = await fetch(`${repoUrl(cfg)}/git/blobs/${j.sha}`, { headers: headers(cfg), cache: 'no-store' });
    if (!blob.ok) throw await apiError(blob);
    return { sha: j.sha, text: b64decode((await blob.json()).content) };
  }
  return { sha: j.sha, text: b64decode(j.content) };
}

async function putFile(cfg, path, text, sha, message) {
  const body = { message, content: b64encode(text), branch: cfg.branch };
  if (sha) body.sha = sha;
  const put = (b) => fetch(contentUrl(cfg, path), { method: 'PUT', headers: headers(cfg, true), body: JSON.stringify(b) });
  let res = await put(body);
  if (!res.ok && !sha && [404, 409, 422].includes(res.status)) {
    // A brand-new repo with no commits has no branch yet: create the first file on the default branch instead.
    const { branch, ...noBranch } = body;
    const retry = await put(noBranch);
    if (retry.ok) res = retry;
  }
  if (!res.ok) throw await apiError(res);
  return (await res.json()).content.sha;
}

function deviceName() {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  if (/Android/.test(ua)) return 'Android';
  if (/Windows/.test(ua)) return 'Windows';
  if (/Mac/.test(ua)) return 'Mac';
  return 'web';
}

const progressPath = (cfg) => {
  const dir = cfg.path.includes('/') ? cfg.path.slice(0, cfg.path.lastIndexOf('/') + 1) : '';
  return `${dir}PROGRESS.md`;
};

async function writeProgress(cfg, data) {
  const path = progressPath(cfg);
  const text = progressMarkdown(data);
  const cur = await getFile(cfg, path);
  const strip = (t) => t.replace(/^_Updated.*$/m, ''); // ignore the timestamp line when comparing
  if (cur && strip(cur.text) === strip(text)) return;
  await putFile(cfg, path, text, cur?.sha, `Update PROGRESS.md from ${deviceName()}`);
}

/** Check the repo is reachable with this token; returns repo info. */
export async function testConfig(cfg) {
  const res = await fetch(repoUrl(cfg), { headers: headers(cfg), cache: 'no-store' });
  if (!res.ok) throw await apiError(res);
  const j = await res.json();
  // GitHub reports size 0 for tiny repos (e.g. just a README), so check for the branch instead of trusting size.
  const br = await fetch(`${repoUrl(cfg)}/branches/${encodeURIComponent(cfg.branch)}`, { headers: headers(cfg), cache: 'no-store' });
  let branchExists = br.ok;
  let empty = false;
  if (!branchExists) {
    const list = await fetch(`${repoUrl(cfg)}/branches?per_page=1`, { headers: headers(cfg), cache: 'no-store' });
    empty = list.ok && (await list.json()).length === 0;
  }
  return { private: j.private, defaultBranch: j.default_branch, canPush: j.permissions ? !!j.permissions.push : null, branchExists, empty };
}

let running = null;
let again = false;

export function syncNow() {
  if (running) { again = true; return running; }
  running = doSync().finally(() => {
    running = null;
    if (again) { again = false; syncNow(); }
  });
  return running;
}

async function doSync(attempt = 0) {
  const cfg = getConfig();
  if (!cfg) { setStatus({ state: 'off' }); return; }
  if (!navigator.onLine) { setStatus({ state: 'offline' }); return; }
  setStatus({ state: 'syncing', msg: '' });
  try {
    const local = getState();
    const startedAt = local.updatedAt;
    const remote = await getFile(cfg, cfg.path);
    let remoteData = null;
    if (remote) {
      try { remoteData = JSON.parse(remote.text); } catch { throw new Error(`${cfg.path} in the repo isn't valid JSON. Fix or delete it on GitHub.`); }
    }
    const merged = remoteData ? merge(local, remoteData) : local;

    if (!remoteData || !sameData(remoteData, merged)) {
      try {
        await putFile(cfg, cfg.path, JSON.stringify(canonical(merged), null, 1) + '\n', remote?.sha, `Sync from ${deviceName()}`);
      } catch (e) {
        // someone else wrote in between: start again from their version
        if ((e.status === 409 || e.status === 422) && /sha/i.test(e.detail || '') && attempt < 2) return doSync(attempt + 1);
        throw e;
      }
      if (merged.settings?.progressMd !== false) {
        await writeProgress(cfg, merged).catch((err) => console.warn('PROGRESS.md not written:', err));
      }
    }

    // fold in anything edited while we were talking to GitHub
    const now = getState();
    const final = merge(now, merged);
    if (!sameData(now, final)) replaceState(final, 'sync');
    if (now.updatedAt !== startedAt) again = true; // edited mid-sync: push those edits next
    else setDirty(false);
    setStatus({ state: 'ok', at: Date.now(), msg: '' });
  } catch (e) {
    setStatus({ state: navigator.onLine ? 'error' : 'offline', msg: e.message || String(e) });
  }
}

let timer = null;
export function initSync() {
  subscribe((source) => {
    if (source !== 'local') return;
    setDirty(true);
    if (!getConfig()) return;
    clearTimeout(timer);
    if (!navigator.onLine) { setStatus({ state: 'offline' }); return; }
    setStatus({ state: 'pending' });
    timer = setTimeout(syncNow, 3000);
  });
  addEventListener('online', () => getConfig() && syncNow());
  addEventListener('offline', () => getConfig() && setStatus({ state: 'offline' }));
  document.addEventListener('visibilitychange', () => {
    if (!getConfig()) return;
    if (document.visibilityState === 'visible' || isDirty()) syncNow();
  });
  setInterval(() => { if (getConfig() && document.visibilityState === 'visible') syncNow(); }, 5 * 60 * 1000);
  if (getConfig()) syncNow(); else setStatus({ state: 'off' });
}
