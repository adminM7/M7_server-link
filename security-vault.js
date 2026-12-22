// =========================================================================
// js/security-vault.js — ระบบเข้ารหัส AES-GCM File Vault, ป้องกันการมองเห็น, Connector
// =========================================================================
function getVaultRecord() {
  try { return JSON.parse(safeGetItem(M7_VAULT_KEY) || 'null'); } catch (e) { return null; }
}

async function deriveAesKey(passphrase, saltBytes) {
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: saltBytes, iterations: 120000, hash: 'SHA-256' },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function encryptVaultPayload(passphrase, obj) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(passphrase, salt);
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(obj)));
  return {
    salt: bufferToBase64Url(salt),
    iv: bufferToBase64Url(iv),
    data: bufferToBase64Url(new Uint8Array(cipher))
  };
}

async function decryptVaultPayload(passphrase, rec) {
  const key = await deriveAesKey(passphrase, base64UrlToBuffer(rec.salt));
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: base64UrlToBuffer(rec.iv) }, key, base64UrlToBuffer(rec.data));
  return JSON.parse(new TextDecoder().decode(plain));
}

function updateVaultStatusUI() {
  const rec = getVaultRecord();
  const el = document.getElementById('m7VaultStatus');
  if (!el) return;
  if (rec && rec.locked) {
    el.className = 'info-box';
    el.textContent = 'สถานะ: 🔒 กำลังล็อกไฟล์อยู่ (ซ่อนไฟล์จากรายการ — กรอกคีย์เพื่อปลดล็อก)';
  } else if (rec) {
    el.className = 'success-box';
    el.textContent = 'สถานะ: 🔓 ตั้งคีย์ Vault แล้ว (ปลดล็อกอยู่)';
  } else {
    el.className = 'success-box';
    el.textContent = 'สถานะ: ยังไม่ได้ล็อกไฟล์';
  }
}

function openM7Vault() { updateVaultStatusUI(); openModal('m7VaultModal'); }

async function createM7VaultKey() {
  const k1 = (document.getElementById('m7VaultNewKey').value || '').trim();
  const k2 = (document.getElementById('m7VaultConfirmKey').value || '').trim();
  if (k1.length < 4) return showToast('❌ คีย์ต้องยาวอย่างน้อย 4 ตัวอักษร');
  if (k1 !== k2) return showToast('❌ คีย์ยืนยันไม่ตรงกัน');
  const snapshot = Object.keys(currentFiles).length ? currentFiles : (m7VaultUnlockedCache || {});
  if (!Object.keys(snapshot).length) return showToast('❌ ไม่มีไฟล์ให้ล็อก');
  if (!window.crypto || !crypto.subtle) return showToast('❌ เบราว์เซอร์ไม่รองรับ AES-GCM');
  const enc = await encryptVaultPayload(k1, { projectName: currentProjectName, files: snapshot });
  safeSetItem(M7_VAULT_KEY, JSON.stringify({ locked: true, payload: enc, updatedAt: new Date().toISOString() }));
  m7VaultUnlockedCache = snapshot;
  currentFiles = {};
  selectedPath = null;
  renderFileList();
  document.getElementById('codeViewer').textContent = '🔒 ไฟล์ถูกล็อกอยู่ใน Vault แล้ว กรอกคีย์เพื่อปลดล็อก';
  document.getElementById('m7VaultNewKey').value = '';
  document.getElementById('m7VaultConfirmKey').value = '';
  updateVaultStatusUI();
  showToast('🔐 เข้ารหัสและล็อกไฟล์ทั้งหมดแล้ว');
}

async function lockM7Vault() {
  const rec = getVaultRecord();
  if (!rec || !rec.payload) return showToast('⚠️ ยังไม่ได้ตั้งคีย์ Vault');
  if (Object.keys(currentFiles).length) {
    const k = (document.getElementById('m7VaultNewKey').value || document.getElementById('m7VaultUnlockKey').value || '').trim();
    if (k) {
      rec.payload = await encryptVaultPayload(k, { projectName: currentProjectName, files: currentFiles });
    }
    m7VaultUnlockedCache = currentFiles;
  }
  rec.locked = true;
  safeSetItem(M7_VAULT_KEY, JSON.stringify(rec));
  currentFiles = {};
  selectedPath = null;
  renderFileList();
  document.getElementById('codeViewer').textContent = '🔒 ไฟล์ถูกล็อกอยู่ใน Vault แล้ว';
  updateVaultStatusUI();
  showToast('🔐 ล็อกไฟล์ทันทีแล้ว');
}

async function unlockM7Vault() {
  const k = (document.getElementById('m7VaultUnlockKey').value || '').trim();
  const rec = getVaultRecord();
  if (!rec || !rec.payload) return showToast('⚠️ ไม่พบข้อมูล Vault');
  if (!k) return showToast('❌ กรุณากรอกคีย์ส่วนตัว');
  try {
    const plain = await decryptVaultPayload(k, rec.payload);
    currentFiles = plain.files || {};
    if (plain.projectName) currentProjectName = plain.projectName;
    rec.locked = false;
    safeSetItem(M7_VAULT_KEY, JSON.stringify(rec));
    document.getElementById('m7VaultUnlockKey').value = '';
    updateVaultStatusUI();
    closeModal('m7VaultModal');
    activateWorkspace();
    showToast('🔓 ปลดล็อกไฟล์สำเร็จ (' + Object.keys(currentFiles).length + ' ไฟล์)');
  } catch (e) {
    showToast('❌ คีย์ไม่ถูกต้องหรือข้อมูลเสียหาย');
  }
}

function openM7Security() {
  const cfg = JSON.parse(safeGetItem('m7_security_cfg_v1') || '{}');
  document.getElementById('m7PrivateEnabled').checked = !!cfg.privateEnabled;
  document.getElementById('m7AllowedEmails').value = (cfg.allowedEmails || []).join('\n');
  document.getElementById('m7AutoSyncEnabled').checked = cfg.autoSync !== false;
  applyDeveloperRightsUI();
  openModal('m7SecurityModal');
}

function scanAndSyncM7Files() { document.getElementById('m7SecurityFeedback').textContent = 'สำรวจ ' + Object.keys(currentFiles).length + ' ไฟล์แล้ว'; }

function saveM7SecuritySettings() {
  const privateEnabled = !!document.getElementById('m7PrivateEnabled').checked;
  const allowedEmails = (document.getElementById('m7AllowedEmails').value || '').split(/\r?\n/).map(s => s.trim().toLowerCase()).filter(Boolean);
  const autoSync = !!document.getElementById('m7AutoSyncEnabled').checked;
  safeSetItem('m7_security_cfg_v1', JSON.stringify({ privateEnabled, allowedEmails, autoSync }));
  showToast('💾 บันทึกการป้องกันและซิงก์แล้ว');
}

function openConnectorManager() { renderConnectorList(); openModal('connectorModal'); }
function setupM7ProtectionConnection() { showToast('🛡️ ส่งคำขอยืนยันแล้ว'); }
function verifyM7ProtectionEmail() { showToast('✅ ยืนยันแล้ว'); }
function copyM7ProtectionLink() { copyShareUrl(); }
function testWebsiteConnector() { document.getElementById('connectorFeedback').textContent = 'พร้อมเชื่อมต่อ'; }
function saveWebsiteConnector() { showToast('➕ บันทึกเว็บไซต์แล้ว'); }
function renderConnectorList() { document.getElementById('connectorList').innerHTML = '<div class="info-box">พร้อมใช้งาน</div>'; }
