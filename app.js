// =========================================================================
// js/app.js — จุดเริ่มต้นการทำงาน (Initialization & Event Listeners)
// =========================================================================
document.getElementById('linkEngineModeSelect').addEventListener('change', function(e) {
  document.getElementById('customApiGroup').style.display = e.target.value === 'self-api' ? 'flex' : 'none';
});

document.getElementById('fileInput').addEventListener('change', async e => {
  if (e.target.files[0]) await processUploadedFile(e.target.files[0]);
});

const dropZone = document.getElementById('dropZone');
dropZone.addEventListener('dragover', e => e.preventDefault());
dropZone.addEventListener('drop', async e => {
  e.preventDefault();
  if (e.dataTransfer.files.length) await processUploadedFile(e.dataTransfer.files[0]);
});

document.getElementById('addAssetInput').addEventListener('change', async function(e) {
  const files = Array.from(e.target.files || []);
  if (!files.length) return;
  for (const f of files) {
    const mime = f.type || getMimeType(f.name);
    const isBinary = /^(image\/|audio\/|video\/|application\/pdf|font\/)/.test(mime) || /\.(png|jpe?g|gif|webp|ico|woff2?|ttf|eot|mp3|mp4|pdf)$/i.test(f.name);
    if (isBinary) {
      const dataUrl = await new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(f); });
      currentFiles[f.name] = { dataUrl, mime, isBinary: true };
    } else {
      const text = await f.text();
      currentFiles[f.name] = { text, mime, isBinary: false };
    }
  }
  activateWorkspace();
  await saveAndGeneratePublicLink(false);
  showToast('📎 แนบไฟล์สำเร็จ (' + files.length + ' ไฟล์)');
});

window.addEventListener('DOMContentLoaded', async function() {
  applyGuiPrefs(loadGuiPrefs());
  updateAccountUI();
  await refreshSavedCount();

  document.getElementById('customBaseUrlInput').value = safeGetItem(CUSTOM_BASE_KEY) || '';
  const savedMode = safeGetItem(LINK_MODE_KEY) || 'cloud-short';
  document.getElementById('linkEngineModeSelect').value = savedMode;
  document.getElementById('customApiUrlInput').value = safeGetItem(CUSTOM_API_KEY) || '';
  document.getElementById('customApiGroup').style.display = savedMode === 'self-api' ? 'flex' : 'none';

  if (isNonHttpOrigin() && !safeGetItem(CUSTOM_BASE_KEY)) {
    document.getElementById('localFileWarning').classList.add('show');
  }

  const rawHash = window.location.hash || '';
  const cleanHash = rawHash.split('&')[0].split('?')[0];
  const runHashLoader = async () => {
    if (cleanHash.startsWith('#g=')) await loadFromCloudShortCode(cleanHash.slice(3));
    else if (cleanHash.startsWith('#s=')) await loadFromShortSlug(cleanHash.slice(3));
    else if (cleanHash.startsWith('#c=')) await loadFromCompressedHash(cleanHash.slice(3));
    else if (cleanHash.startsWith('#share=')) await loadFromPublicShareHash(cleanHash.slice(7));
    else if (cleanHash.startsWith('#project=')) await loadFromLocalProject(cleanHash.slice(9));
  };

  if (hasGeneratedLinkHash()) {
    await runHashLoader();
  } else if (!isOwnerVerifiedSession()) {
    showOwnerGate('direct');
  }
});

window.__M7_BUILD_INFO__ = { file: 'index.html', updatedAt: '2026-12-22', singleFile: false, modular: true };
