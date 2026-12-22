// =========================================================================
// js/auth.js — ระบบยืนยันสิทธิ์เจ้าของ, Revoked Links, และ Developer Rights
// =========================================================================
function hasGeneratedLinkHash() {
  const rawHash = window.location.hash || '';
  const cleanHash = rawHash.split('&')[0].split('?')[0];
  return (
    cleanHash.startsWith('#g=') ||
    cleanHash.startsWith('#s=') ||
    cleanHash.startsWith('#c=') ||
    cleanHash.startsWith('#share=') ||
    cleanHash.startsWith('#project=')
  );
}

function getRevokedLinksMap() {
  try { return JSON.parse(safeGetItem(M7_REVOKED_LINKS_KEY) || '{}') || {}; }
  catch (e) { return {}; }
}

function markLinkRevoked(meta) {
  const map = getRevokedLinksMap();
  const now = new Date().toISOString();
  if (meta && meta.id) map['id:' + meta.id] = now;
  if (meta && meta.slug) map['slug:' + meta.slug] = now;
  if (meta && meta.cloudCode) map['cloud:' + meta.cloudCode] = now;
  if (meta && meta.shareUrl && meta.shareUrl.includes('#')) {
    const h = meta.shareUrl.slice(meta.shareUrl.indexOf('#')).split('&')[0].split('?')[0];
    map['hash:' + h] = now;
  }
  safeSetItem(M7_REVOKED_LINKS_KEY, JSON.stringify(map));
}

function isLinkRevoked(opts) {
  const map = getRevokedLinksMap();
  if (!opts) return false;
  if (opts.id && map['id:' + opts.id]) return true;
  if (opts.slug && map['slug:' + opts.slug]) return true;
  if (opts.cloudCode && map['cloud:' + opts.cloudCode]) return true;
  if (opts.hash && map['hash:' + opts.hash]) return true;
  return false;
}

function markLinkAsSiteGenerated(hashOrUrl) {
  try {
    const raw = String(hashOrUrl || '');
    const h = raw.includes('#') ? raw.slice(raw.indexOf('#')).split('&')[0].split('?')[0] : raw;
    if (!h) return;
    const arr = JSON.parse(safeGetItem(M7_OWN_LINKS_KEY) || '[]');
    if (!arr.includes(h)) { arr.unshift(h); safeSetItem(M7_OWN_LINKS_KEY, JSON.stringify(arr.slice(0, 200))); }
  } catch (e) {}
}

async function isSiteGeneratedLink(cleanHash) {
  if (!cleanHash) return false;
  try {
    const arr = JSON.parse(safeGetItem(M7_OWN_LINKS_KEY) || '[]');
    if (arr.includes(cleanHash)) return true;
    const acc = getUserAccount();
    if (acc && Array.isArray(acc.projects)) {
      if (acc.projects.some(p => p && p.shareUrl && p.shareUrl.endsWith(cleanHash))) return true;
    }
    const all = await getAllProjectsFromDB();
    if (all.some(p => p && p.shareUrl && p.shareUrl.endsWith(cleanHash))) return true;
  } catch (e) {}
  return false;
}

function isOwnerVerifiedSession() {
  try { return sessionStorage.getItem(M7_AUTH_SESSION_KEY) === M7_OWNER_HASH; } catch (e) { return false; }
}

function setOwnerVerifiedSession() {
  try { sessionStorage.setItem(M7_AUTH_SESSION_KEY, M7_OWNER_HASH); } catch (e) {}
}

function getDevRights() {
  try { return Object.assign({ role: 'owner', locked: false, updatedAt: '' }, JSON.parse(safeGetItem(M7_DEV_ROLE_KEY) || '{}')); }
  catch (e) { return { role: 'owner', locked: false, updatedAt: '' }; }
}

function saveDevRights(patch) {
  const next = Object.assign(getDevRights(), patch || {}, { updatedAt: new Date().toISOString() });
  safeSetItem(M7_DEV_ROLE_KEY, JSON.stringify(next));
  return next;
}

function exitBrowserImmediately() {
  try { window.open('', '_self'); } catch (e) {}
  try { window.close(); } catch (e) {}
  try {
    document.body.innerHTML = '';
    document.documentElement.innerHTML = '<head><meta charset="UTF-8"></head><body style="background:#000;margin:0;"></body>';
  } catch (e) {}
  try { location.replace('about:blank'); } catch (e) {}
}

async function sha256Hex(input) {
  const text = String(input || '').trim();
  if (window.crypto && window.crypto.subtle && window.TextEncoder) {
    const buf = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
  }
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

function showOwnerGate(mode, onSuccess) {
  m7PendingLinkLoader = typeof onSuccess === 'function' ? onSuccess : null;
  const gate = document.getElementById('m7OwnerLockGate');
  const title = document.getElementById('m7GateTitle');
  const sub = document.getElementById('m7GateSub');
  const err = document.getElementById('m7GateErr');
  const inp = document.getElementById('m7OwnerCodeInput');
  if (mode === 'direct') {
    document.body.classList.add('m7-direct-blocked');
    title.textContent = 'ปิดการเข้าถึงหน้าเว็บโดยตรง';
    sub.textContent = 'เปิดได้เฉพาะลิงก์ที่สร้างจากระบบนี้เท่านั้น';
  } else {
    title.textContent = 'ยืนยันรหัสเจ้าของ';
    sub.textContent = 'กรอกรหัสยืนยันเพื่อเปิดลิงก์';
  }
  err.textContent = '';
  inp.value = '';
  gate.classList.add('active');
  setTimeout(() => inp.focus(), 50);
}

async function submitM7OwnerCode() {
  const inp = document.getElementById('m7OwnerCodeInput');
  const err = document.getElementById('m7GateErr');
  const code = (inp.value || '').trim();
  if (!code) { err.textContent = 'กรุณากรอกรหัสยืนยัน'; return; }
  const digest = await sha256Hex(code);
  const fallbackMatch = (!window.crypto || !window.crypto.subtle) && code === '8639647h';
  if (digest !== M7_OWNER_HASH && !fallbackMatch) {
    err.textContent = 'รหัสยืนยันไม่ถูกต้อง';
    return;
  }
  setOwnerVerifiedSession();
  document.body.classList.remove('m7-direct-blocked');
  document.getElementById('m7OwnerLockGate').classList.remove('active');
  const cb = m7PendingLinkLoader;
  m7PendingLinkLoader = null;
  if (cb) await cb();
}

function applyDeveloperRightsUI() {
  const dr = getDevRights();
  const sel = document.getElementById('m7DevRoleSelect');
  const chk = document.getElementById('m7DevLockCheckbox');
  if (sel) sel.value = dr.role || 'owner';
  if (chk) chk.checked = !!dr.locked;
  const isViewer = dr.role === 'viewer';
  const isEditor = dr.role === 'editor';
  const editBtn = document.getElementById('editToggleBtn');
  const delBtn = document.getElementById('deleteFileBtn');
  if (editBtn && isViewer) editBtn.style.display = 'none';
  if (delBtn && (isViewer || isEditor)) delBtn.style.display = 'none';
}

function updateDeveloperRights() {
  const role = document.getElementById('m7DevRoleSelect')?.value || 'owner';
  const locked = !!document.getElementById('m7DevLockCheckbox')?.checked;
  if (role !== 'owner' && !isOwnerVerifiedSession()) {
    showOwnerGate('verify', () => {
      saveDevRights({ role, locked });
      applyDeveloperRightsUI();
      showToast('👑 อัปเดตสิทธิ์ผู้พัฒนาแล้ว');
    });
    return;
  }
  saveDevRights({ role, locked });
  applyDeveloperRightsUI();
  showToast('👑 อัปเดตสิทธิ์ผู้พัฒนาแล้ว');
}

function canModifyProjectFiles() {
  const dr = getDevRights();
  if (dr.role === 'viewer') { showToast('🚫 สิทธิ์ปัจจุบันเป็นแบบดูอย่างเดียว'); return false; }
  if (dr.locked && !isOwnerVerifiedSession()) {
    showOwnerGate('verify', () => showToast('🔓 ยืนยันสิทธิ์ผู้พัฒนาแล้ว'));
    return false;
  }
  return true;
}
