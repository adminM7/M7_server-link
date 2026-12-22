// =========================================================================
// js/ui.js — จัดการหน้าจอ UI, ธีม, Modal, Tabs, รายการไฟล์, และ Editor
// =========================================================================
function loadGuiPrefs() {
  try { return Object.assign({}, defaultGuiPrefs, JSON.parse(safeGetItem(GUI_PREFS_KEY)) || {}); }
  catch (e) { return Object.assign({}, defaultGuiPrefs); }
}

function applyGuiPrefs(prefs) {
  document.documentElement.setAttribute('data-theme', prefs.theme || 'midnight');
  document.documentElement.setAttribute('data-accent', prefs.accent || 'indigo');
  document.documentElement.style.setProperty('--radius-base', (prefs.radius || 10) + 'px');
  document.documentElement.style.setProperty('--editor-font-size', (prefs.fontSize || 13) + 'px');
  const titleText = (prefs.brandTitle || 'M7 ค่าย').trim() || 'M7 ค่าย';
  document.getElementById('brandTitle').textContent = titleText;
  const logoEl = document.getElementById('brandLogo');
  if (logoEl && !logoEl.querySelector('img')) {
    logoEl.innerHTML = '<img src="assets/m7-logo.png" alt="M7 Logo" style="width:100%;height:100%;object-fit:cover;border-radius:inherit;">';
  }
  document.querySelectorAll('#themePresetGrid .theme-card').forEach(el => el.classList.toggle('active', el.dataset.val === prefs.theme));
  document.querySelectorAll('#accentPickerRow .accent-dot').forEach(el => el.classList.toggle('active', el.dataset.val === prefs.accent));
  const rSlider = document.getElementById('radiusSlider');
  if (rSlider) { rSlider.value = prefs.radius; document.getElementById('radiusLabel').textContent = prefs.radius + 'px'; }
  const fSlider = document.getElementById('fontSizeSlider');
  if (fSlider) { fSlider.value = prefs.fontSize; document.getElementById('fontSizeLabel').textContent = prefs.fontSize + 'px'; }
  const bInput = document.getElementById('customBrandInput');
  if (bInput && document.activeElement !== bInput) bInput.value = prefs.brandTitle;
}

function setGuiOption(key, val) {
  const prefs = loadGuiPrefs();
  prefs[key] = (key === 'radius' || key === 'fontSize') ? Number(val) : val;
  safeSetItem(GUI_PREFS_KEY, JSON.stringify(prefs));
  applyGuiPrefs(prefs);
}

function resetGuiSettings() {
  safeSetItem(GUI_PREFS_KEY, JSON.stringify(defaultGuiPrefs));
  applyGuiPrefs(defaultGuiPrefs);
  showToast('🔄 รีเซ็ตการตกแต่ง GUI เป็นค่าเริ่มต้นแล้ว');
}

function showLoading(show, text, errorMsg) {
  const el = document.getElementById('loadingScreen');
  const spinner = document.getElementById('loadingSpinner');
  const errBox = document.getElementById('loadingErrorBox');
  const errMsgEl = document.getElementById('loadingErrorMsg');
  document.getElementById('loadingText').textContent = text || 'กำลังเปิดหน้าเว็บ...';
  el.classList.toggle('active', !!show);
  if (errorMsg) {
    spinner.style.display = 'none';
    document.getElementById('loadingText').style.display = 'none';
    if (errMsgEl) errMsgEl.style.display = 'none';
    errBox.style.display = 'flex';
  } else {
    spinner.style.display = 'block';
    document.getElementById('loadingText').style.display = 'block';
    errBox.style.display = 'none';
  }
}

function clearHashAndOpenEditor() {
  try { history.replaceState(null, '', window.location.pathname + window.location.search); } catch (e) {}
  document.body.classList.remove('shared-mode');
  showLoading(false);
}

function showToast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.style.display = 'block';
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => { t.style.display = 'none'; }, 3800);
}

function openModal(id) {
  if (id === 'savedModal') renderSavedList();
  if (id === 'accountModal') renderAccountModal();
  if (id === 'guiModal') applyGuiPrefs(loadGuiPrefs());
  if (id === 'connectorModal') renderConnectorList();
  document.getElementById(id).classList.add('open');
}

function closeModal(id) { document.getElementById(id).classList.remove('open'); }

function switchTab(tabName) {
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === tabName));
  document.querySelectorAll('.pane').forEach(p => p.classList.remove('active'));
  document.getElementById('pane-' + tabName).classList.add('active');
}

function activateWorkspace() {
  document.getElementById('emptyState').classList.add('hidden');
  document.getElementById('linkBar').classList.add('active');
  ensureShareUrlDisplayed(false);
  renderFileList();
  const keys = Object.keys(currentFiles);
  const entry = keys.find(k => k.toLowerCase() === 'index.html') || keys[0];
  if (entry) selectFile(entry);
  runActiveFileNow();
}

function renderFileList() {
  const list = document.getElementById('fileList');
  list.innerHTML = '';
  const allKeys = Object.keys(currentFiles);
  document.getElementById('mobileFileCount').textContent = allKeys.length;
  const q = (document.getElementById('fileSearchInput')?.value || '').trim().toLowerCase();
  allKeys.filter(p => !q || p.toLowerCase().includes(q)).forEach(path => {
    const row = document.createElement('div');
    row.className = 'file-row' + (path === selectedPath ? ' selected' : '');
    const btn = document.createElement('button');
    btn.className = 'file-item';
    btn.textContent = (currentFiles[path].isBinary ? '🖼️ ' : '📄 ') + path;
    btn.onclick = () => selectFile(path);
    row.appendChild(btn);
    const actions = document.createElement('div');
    actions.className = 'file-mini-actions';
    const delBtn = document.createElement('button');
    delBtn.className = 'file-mini-btn del';
    delBtn.title = 'ลบไฟล์นี้';
    delBtn.textContent = '🗑️';
    delBtn.onclick = (ev) => { ev.stopPropagation(); deleteProjectFile(path); };
    actions.appendChild(delBtn);
    row.appendChild(actions);
    list.appendChild(row);
  });
}

function selectFile(path) {
  selectedPath = path;
  renderFileList();
  const file = currentFiles[path];
  if (!file) return;
  document.getElementById('currentFileName').textContent = path;
  document.getElementById('codeViewer').textContent = file.text || '';
  document.getElementById('editToggleBtn').style.display = 'inline-flex';
  document.getElementById('deleteFileBtn').style.display = 'inline-flex';
}

function toggleEditMode(forceState) {
  if (!selectedPath || !currentFiles[selectedPath]) return;
  isEditing = typeof forceState === 'boolean' ? forceState : !isEditing;
  const viewer = document.getElementById('codeViewer');
  const editor = document.getElementById('codeEditor');
  const editBtn = document.getElementById('editToggleBtn');
  const runBtn = document.getElementById('runEditedBtn');
  if (isEditing) {
    editor.value = currentFiles[selectedPath].text || '';
    viewer.style.display = 'none'; editor.style.display = 'block';
    editBtn.textContent = 'ยกเลิก'; runBtn.style.display = 'inline-flex';
  } else {
    viewer.style.display = 'block'; editor.style.display = 'none';
    editBtn.textContent = '✏️ แก้ไขโค้ด'; runBtn.style.display = 'none';
  }
}

async function applyEditedCode() {
  if (!selectedPath || !currentFiles[selectedPath]) return;
  currentFiles[selectedPath].text = document.getElementById('codeEditor').value;
  toggleEditMode(false);
  selectFile(selectedPath);
  runActiveFileNow();
  await saveAndGeneratePublicLink(false);
}

function m7SyncVisibilityGuards() {
  document.querySelectorAll('.modal-backdrop').forEach(el => {
    if (!el.classList.contains('open')) el.style.display = 'none';
    else el.style.display = 'flex';
  });
}
