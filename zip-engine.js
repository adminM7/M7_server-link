// =========================================================================
// js/zip-engine.js — แตกไฟล์ ZIP/HTML และจัดการไฟล์ในโปรเจกต์
// =========================================================================
async function inflateRawBytes(bytes) {
  if (typeof DecompressionStream !== 'undefined') {
    try {
      const ds = new DecompressionStream('deflate-raw');
      const writer = ds.writable.getWriter();
      writer.write(bytes);
      writer.close();
      const out = await new Response(ds.readable).arrayBuffer();
      return new Uint8Array(out);
    } catch (e) {}
  }
  throw new Error('DecompressionStream unavailable');
}

async function extractZipEntries(arrayBuffer) {
  const bytes = new Uint8Array(arrayBuffer);
  const view = new DataView(arrayBuffer);
  const files = {};
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocdOffset = i; break; }
  }
  if (eocdOffset < 0) return null;
  const totalEntries = view.getUint16(eocdOffset + 10, true);
  let cdOffset = view.getUint32(eocdOffset + 16, true);
  const decoder = new TextDecoder('utf-8', { fatal: false });

  for (let idx = 0; idx < totalEntries; idx++) {
    if (cdOffset + 46 > bytes.length || view.getUint32(cdOffset, true) !== 0x02014b50) break;
    const flags = view.getUint16(cdOffset + 8, true);
    const method = view.getUint16(cdOffset + 10, true);
    const compSize = view.getUint32(cdOffset + 20, true);
    const nameLen = view.getUint16(cdOffset + 28, true);
    const extraLen = view.getUint16(cdOffset + 30, true);
    const commentLen = view.getUint16(cdOffset + 32, true);
    const localHeaderOffset = view.getUint32(cdOffset + 42, true);
    const rawName = bytes.slice(cdOffset + 46, cdOffset + 46 + nameLen);
    const entryName = decoder.decode(rawName).replace(/\\/g, '/').replace(/^\/+/, '');
    cdOffset += 46 + nameLen + extraLen + commentLen;

    if (!entryName || entryName.endsWith('/') || entryName.startsWith('__MACOSX/')) continue;
    if (localHeaderOffset + 30 > bytes.length || view.getUint32(localHeaderOffset, true) !== 0x04034b50) continue;
    const lNameLen = view.getUint16(localHeaderOffset + 26, true);
    const lExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen;
    const compData = bytes.slice(dataStart, dataStart + compSize);

    let rawData = compData;
    if (method === 8) {
      try { rawData = await inflateRawBytes(compData); } catch (e) { continue; }
    } else if (method !== 0) {
      continue;
    }

    const cleanPath = entryName.replace(/^\.\//, '');
    const mime = getMimeType(cleanPath);
    const isBinary = /^(image\/|audio\/|video\/|application\/pdf|font\/)/.test(mime) || /\.(png|jpe?g|gif|webp|ico|woff2?|ttf|eot|mp3|mp4|pdf)$/i.test(cleanPath);
    if (isBinary) {
      const parts = [];
      const step = 0x8000;
      for (let i = 0; i < rawData.length; i += step) {
        parts.push(String.fromCharCode.apply(null, rawData.subarray(i, i + step)));
      }
      files[cleanPath] = { dataUrl: 'data:' + mime + ';base64,' + btoa(parts.join('')), mime, isBinary: true };
    } else {
      files[cleanPath] = { text: decoder.decode(rawData), mime, isBinary: false };
    }
  }
  return Object.keys(files).length ? files : null;
}

function normalizeZipRoot(filesMap) {
  const keys = Object.keys(filesMap);
  if (!keys.length) return filesMap;
  const firstSlash = keys[0].indexOf('/');
  if (firstSlash > 0) {
    const prefix = keys[0].slice(0, firstSlash + 1);
    if (keys.every(k => k.startsWith(prefix))) {
      const stripped = {};
      for (const k of keys) stripped[k.slice(prefix.length)] = filesMap[k];
      return stripped;
    }
  }
  return filesMap;
}

async function processUploadedFile(file) {
  showToast('⏳ กำลังแตกไฟล์และสร้างลิงก์...');
  currentProjectName = file.name.replace(/\.[^/.]+$/, '') || 'm7-web';
  currentProjectId = 'proj-' + Date.now();
  currentShortSlug = generateShortSlug();
  currentCloudCode = null;
  currentFiles = {};

  const buf = await file.arrayBuffer();
  const sig = new Uint8Array(buf.slice(0, 4));
  const isZipSig = sig[0] === 0x50 && sig[1] === 0x4b && (sig[2] === 0x03 || sig[2] === 0x05);
  const looksLikeZip = file.name.toLowerCase().endsWith('.zip') || isZipSig;

  if (looksLikeZip) {
    const extracted = await extractZipEntries(buf);
    if (extracted) {
      currentFiles = normalizeZipRoot(extracted);
      showToast('✅ แตกไฟล์ ZIP สำเร็จ (' + Object.keys(currentFiles).length + ' ไฟล์)');
    } else {
      showToast('⚠️ ไม่สามารถแตกไฟล์ ZIP นี้ได้ในเบราว์เซอร์');
      return;
    }
  } else {
    const text = new TextDecoder('utf-8', { fatal: false }).decode(buf);
    const fname = /\.(html?|css|js|json|txt|md|svg|xml)$/i.test(file.name) ? file.name : 'index.html';
    currentFiles[fname] = { text, mime: getMimeType(fname), isBinary: false };
  }

  activateWorkspace();
  ensureShareUrlDisplayed(true);
  await saveAndGeneratePublicLink(false);
}

async function createStarterProject() {
  currentProjectName = 'm7-project';
  currentProjectId = 'proj-' + Date.now();
  currentShortSlug = generateShortSlug();
  currentCloudCode = null;
  currentFiles = {
    'index.html': { text: '<!DOCTYPE html>\n<html lang="th">\n<head><meta charset="UTF-8"><title>M7 ค่าย</title></head>\n<body style="background:#0f172a;color:#fff;font-family:sans-serif;padding:40px;text-align:center;"><h1>M7 ค่าย พร้อมรัน 🚀</h1></body>\n</html>', mime: 'text/html', isBinary: false }
  };
  activateWorkspace();
  ensureShareUrlDisplayed(true);
  await saveAndGeneratePublicLink(false);
}

function triggerFilePick() { const inp = document.getElementById('fileInput'); inp.value = ''; inp.click(); }
function triggerAddAssets() { document.getElementById('addAssetInput').click(); }
function downloadProjectFilesBackup() {
  const b = new Blob([JSON.stringify({ projectName: currentProjectName, files: currentFiles }, null, 2)], { type:'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = currentProjectName + '.json'; a.click();
}
function renameProjectPrompt() {
  const n = prompt('ชื่อโปรเจกต์:', currentProjectName);
  if (n && n.trim()) { currentProjectName = n.trim(); saveAndGeneratePublicLink(true); }
}

function createNewFile(suggestedName) {
  const name = prompt('ตั้งชื่อไฟล์ใหม่:', suggestedName || 'page.html');
  if (!name || !name.trim()) return;
  const clean = name.trim();
  currentFiles[clean] = { text: '', mime: getMimeType(clean), isBinary: false };
  selectFile(clean);
  toggleEditMode(true);
}
function renameSelectedFile() {
  if (!selectedPath) return;
  const n = prompt('ชื่อใหม่:', selectedPath);
  if (n && n.trim()) { const f = currentFiles[selectedPath]; delete currentFiles[selectedPath]; currentFiles[n.trim()] = f; selectFile(n.trim()); }
}
function duplicateSelectedFile() {
  if (!selectedPath) return;
  const n = selectedPath + '-copy';
  currentFiles[n] = Object.assign({}, currentFiles[selectedPath]);
  selectFile(n);
}
async function deleteSelectedFile() {
  if (!selectedPath) return showToast('ยังไม่ได้เลือกไฟล์');
  await deleteProjectFile(selectedPath);
}

async function deleteProjectFile(path) {
  if (!canModifyProjectFiles()) return;
  if (!path || !currentFiles[path]) return;
  if (!confirm('ลบไฟล์ "' + path + '" ใช่ไหม?')) return;
  delete currentFiles[path];
  if (selectedPath === path) {
    selectedPath = null;
    document.getElementById('currentFileName').textContent = 'ยังไม่ได้เลือกไฟล์';
    document.getElementById('deleteFileBtn').style.display = 'none';
    document.getElementById('codeViewer').textContent = 'เลือกไฟล์ทางซ้ายเพื่อดูหรือแก้ไขโค้ด...';
    document.getElementById('codeEditor').style.display = 'none';
    document.getElementById('codeViewer').style.display = 'block';
    isEditing = false;
  }
  renderFileList();
  const keys = Object.keys(currentFiles);
  if (keys.length) {
    const entry = keys.find(k => k.toLowerCase() === 'index.html') || keys[0];
    selectFile(entry);
    runActiveFileNow();
    await saveAndGeneratePublicLink(false);
  } else {
    document.getElementById('previewFrame').removeAttribute('src');
    document.getElementById('previewFrame').srcdoc = '<!DOCTYPE html><html><body style="background:#0f172a;color:#94a3b8;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;">ไม่มีไฟล์ในโปรเจกต์</body></html>';
    if (currentProjectId) {
      const rec = await getProjectFromDB(currentProjectId);
      if (rec) {
        markLinkRevoked(rec);
        rec.files = {};
        rec.updatedAt = new Date().toISOString();
        await saveProjectToDB(rec);
      }
    }
  }
  showToast('🗑️ ลบไฟล์ ' + path + ' แล้ว');
}

function openQuickAddFileModal() {
  document.getElementById('quickFileNameInput').value = '';
  document.getElementById('quickFileContentInput').value = '';
  const fi = document.getElementById('quickFileImportInput');
  if (fi) fi.value = '';
  openModal('quickAddFileModal');
}
function importFileIntoQuickAdd(input) {
  const f = input.files && input.files[0];
  if (!f) return;
  const nameInp = document.getElementById('quickFileNameInput');
  if (!nameInp.value.trim()) nameInp.value = f.name;
  const reader = new FileReader();
  reader.onload = () => { document.getElementById('quickFileContentInput').value = String(reader.result || ''); };
  reader.readAsText(f);
}
async function confirmQuickAddFile() {
  const rawName = (document.getElementById('quickFileNameInput').value || '').trim().replace(/^\/+/, '');
  if (!rawName) return showToast('❌ กรุณาระบุชื่อไฟล์');
  const content = document.getElementById('quickFileContentInput').value || '';
  currentFiles[rawName] = { text: content, mime: getMimeType(rawName), isBinary: false };
  closeModal('quickAddFileModal');
  activateWorkspace();
  selectFile(rawName);
  await saveAndGeneratePublicLink(false);
  showToast('✅ เพิ่มไฟล์ ' + rawName + ' และรันใหม่แล้ว');
}
