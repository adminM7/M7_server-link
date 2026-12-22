// =========================================================================
// js/storage.js — จัดการ IndexedDB สำหรับโปรเจกต์ และระบบบัญชีผู้ใช้ (Email)
// =========================================================================
function openDB() {
  return new Promise((res, rej) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE_NAME, { keyPath: 'id' });
    req.onsuccess = () => res(req.result);
    req.onerror = () => rej(req.error);
  });
}

async function saveProjectToDB(rec) {
  const i = inMemoryProjects.findIndex(p => p.id === rec.id);
  if (i >= 0) inMemoryProjects[i] = rec; else inMemoryProjects.push(rec);
  try {
    const db = await openDB();
    await new Promise((res, rej) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(rec);
      tx.oncomplete = res;
      tx.onerror = rej;
    });
  } catch (e) {}
}

async function getAllProjectsFromDB() {
  try {
    const db = await openDB();
    const items = await new Promise((res, rej) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => res(req.result || []);
      req.onerror = () => rej(req.error);
    });
    return items.length ? items : inMemoryProjects;
  } catch (e) { return inMemoryProjects; }
}

async function getProjectFromDB(id) { return (await getAllProjectsFromDB()).find(p => p.id === id); }
async function getProjectBySlug(slug) { return (await getAllProjectsFromDB()).find(p => p.slug === slug); }

async function deleteProjectById(id) {
  const targetRec = await getProjectFromDB(id);
  if (targetRec) markLinkRevoked(targetRec);
  else markLinkRevoked({ id });
  inMemoryProjects = inMemoryProjects.filter(p => p.id !== id);
  try {
    const db = await openDB();
    await new Promise((res, rej) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = res;
      tx.onerror = rej;
    });
  } catch (e) {}
  await refreshSavedCount();
  renderSavedList();
}

async function deleteSavedProjectConfirm(id) {
  if (!confirm('ลบโปรเจกต์ที่บันทึกไว้นี้ใช่ไหม?')) return;
  await deleteProjectById(id);
  showToast('🗑️ ลบโปรเจกต์ที่บันทึกแล้ว');
}

async function clearAllSavedProjectsConfirm() {
  if (!confirm('ลบโปรเจกต์ที่บันทึกไว้ทั้งหมดใช่ไหม?')) return;
  const allExisting = await getAllProjectsFromDB();
  allExisting.forEach(rec => markLinkRevoked(rec));
  inMemoryProjects = [];
  try {
    const db = await openDB();
    await new Promise((res, rej) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = res;
      tx.onerror = rej;
    });
  } catch (e) {}
  await refreshSavedCount();
  renderSavedList();
  showToast('🗑️ ลบโปรเจกต์ที่บันทึกไว้ทั้งหมดแล้ว');
}

async function refreshSavedCount() { document.getElementById('savedCount').textContent = (await getAllProjectsFromDB()).length; }

async function renderSavedList() {
  const c = document.getElementById('savedListContainer');
  const all = await getAllProjectsFromDB();
  if (!all.length) { c.innerHTML = '<p style="text-align:center;color:var(--text-muted);padding:20px;">ยังไม่มีโปรเจกต์</p>'; return; }
  const topBar = `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:4px;"><span style="font-size:12px;color:var(--text-muted);">ทั้งหมด ${all.length} โปรเจกต์</span><button class="btn-danger" style="padding:5px 10px;font-size:11px;" onclick="clearAllSavedProjectsConfirm()">🗑️ ลบทั้งหมด</button></div>`;
  c.innerHTML = topBar + all.map(p => `<div class="saved-card"><strong>${escapeHtml(p.name)}</strong><input class="input-box" readonly value="${escapeHtml(p.shareUrl)}" /><div style="display:flex;gap:6px;"><button class="btn-primary" style="flex:1;justify-content:center;" onclick="loadSavedIntoEditor('${p.id}')">เปิดแก้ไข</button><button class="btn-danger" onclick="deleteSavedProjectConfirm('${p.id}')">🗑️ ลบ</button></div></div>`).join('');
}

async function loadSavedIntoEditor(id) {
  const p = await getProjectFromDB(id); if (!p) return;
  currentProjectId = p.id; currentShortSlug = p.slug; currentCloudCode = p.cloudCode; currentProjectName = p.name; currentFiles = p.files || {};
  closeModal('savedModal'); activateWorkspace();
  document.getElementById('shareUrlInput').value = p.shareUrl || getFallbackShareUrl();
}

// Account Functions
function getUserAccount() { try { return JSON.parse(safeGetItem(ACCOUNT_KEY)); } catch (e) { return null; } }

function getCreatorMeta() {
  const acc = getUserAccount();
  return { email: acc?.email || 'owner@m7camp', name: acc?.name || 'M7 ค่าย', syncedAt: new Date().toISOString() };
}

function updateAccountUI() {
  const acc = getUserAccount();
  const btn = document.getElementById('accountBtn');
  if (!btn) return;
  if (acc && acc.email) btn.textContent = '✅ ' + (acc.name || acc.email.split('@')[0]);
  else btn.textContent = '👤 สมัครอีเมล';
}

async function syncProjectToAccount(record) {
  const acc = getUserAccount();
  if (!acc || !acc.email || !record) return;
  const list = Array.isArray(acc.projects) ? acc.projects : [];
  const summary = {
    id: record.id, slug: record.slug, cloudCode: record.cloudCode || null,
    name: record.name, shareUrl: record.shareUrl, expiryMode: record.expiryMode || 'perm',
    expiresAt: record.expiresAt || 0, updatedAt: record.updatedAt || new Date().toISOString()
  };
  const idx = list.findIndex(p => p.id === summary.id);
  if (idx >= 0) list[idx] = summary; else list.unshift(summary);
  acc.projects = list.slice(0, 50);
  safeSetItem(ACCOUNT_KEY, JSON.stringify(acc));
}

function renderAccountModal() {
  const acc = getUserAccount();
  const box = document.getElementById('accountModalBody');
  if (acc && acc.email) {
    const projects = Array.isArray(acc.projects) ? acc.projects : [];
    box.innerHTML = `
      <div class="success-box">
        <b>เข้าสู่ระบบแล้ว:</b> ${escapeHtml(acc.name || acc.email)}<br>
        <span style="font-size:12px;">อีเมล: ${escapeHtml(acc.email)}</span>
      </div>
      <div class="saved-card">
        <div style="font-weight:700;">โปรเจกต์ที่ผูกกับบัญชี (${projects.length})</div>
        ${projects.length ? projects.map(p => `<div style="font-size:12px;color:var(--text-muted);display:flex;justify-content:space-between;gap:8px;"><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHtml(p.name)}</span><span>${escapeHtml(getExpiryLabel(p.expiryMode || 'perm'))}</span></div>`).join('') : '<div style="font-size:12px;color:var(--text-muted);">ยังไม่มีโปรเจกต์ที่ซิงก์</div>'}
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button class="btn-info" style="flex:1;justify-content:center;" onclick="exportAccountBackup()">📤 สำรองข้อมูลบัญชี</button>
        <button class="btn-danger" onclick="logoutEmailAccount()">ออกจากระบบ</button>
      </div>
    `;
  } else {
    box.innerHTML = `
      <div class="info-box">สมัครด้วยอีเมลเพื่อเก็บประวัติลิงก์และสำรองข้อมูลโปรเจกต์ในเครื่องนี้</div>
      <div class="field-group">
        <label>ชื่อที่แสดง</label>
        <input id="regName" class="input-box" placeholder="เช่น M7 Owner" />
      </div>
      <div class="field-group">
        <label>อีเมล</label>
        <input id="regEmail" type="email" class="input-box" placeholder="owner@example.com" />
      </div>
      <button class="btn-primary" style="width:100%;justify-content:center;" onclick="registerEmailAccount()">✅ สมัครและบันทึกอีเมล</button>
    `;
  }
}

function registerEmailAccount() {
  const name = (document.getElementById('regName')?.value || '').trim();
  const email = (document.getElementById('regEmail')?.value || '').trim();
  if (!email || !email.includes('@')) return showToast('❌ กรุณากรอกอีเมลให้ถูกต้อง');
  const prev = getUserAccount() || {};
  const acc = { name: name || email.split('@')[0], email, projects: Array.isArray(prev.projects) ? prev.projects : [], createdAt: prev.createdAt || new Date().toISOString() };
  safeSetItem(ACCOUNT_KEY, JSON.stringify(acc));
  updateAccountUI();
  renderAccountModal();
  showToast('✅ บันทึกอีเมลเรียบร้อย!');
}

function logoutEmailAccount() {
  if (!confirm('ออกจากระบบบัญชีอีเมลใช่ไหม?')) return;
  safeRemoveItem(ACCOUNT_KEY);
  updateAccountUI();
  renderAccountModal();
  showToast('ออกจากระบบแล้ว');
}

function exportAccountBackup() {
  const acc = getUserAccount();
  if (!acc) return;
  const blob = new Blob([JSON.stringify(acc, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'm7-account-backup.json';
  a.click();
}
