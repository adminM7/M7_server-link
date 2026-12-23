// =========================================================================
// js/link-engine.js — M7 ULTRA LINK ENGINE v3 (Cloud Short Link & Chunked Upload)
// =========================================================================

function m7ComputeLinkSig(code) {
  const s = String(code || '');
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 = Math.imul(h2 ^ ch, 0x85ebca6b);
  }
  return ((h1 >>> 0).toString(36) + (h2 >>> 0).toString(36)).slice(0, 6);
}

function m7PackSignedHash(prefix, code) {
  const clean = String(code || '').trim();
  return prefix + clean + '.' + m7ComputeLinkSig(clean);
}

function m7UnpackSignedHash(rawCode) {
  const raw = String(rawCode || '').trim();
  const dotIdx = raw.lastIndexOf('.');
  if (dotIdx <= 0) return { code: raw, sig: '', valid: !!raw }; // ลิงก์รุ่นเก่าไม่มีรหัสต่อท้าย
  const code = raw.slice(0, dotIdx);
  const sig = raw.slice(dotIdx + 1);
  return { code, sig, valid: sig === m7ComputeLinkSig(code) };
}

function getEffectiveBaseUrl() {
  // ลิงก์ต้องชี้กลับมาที่เว็บ M7 ตัวที่กำลังสร้างลิงก์เสมอ
  const web = /^https?:$/.test(window.location.protocol);
  const own = web ? window.location.origin + window.location.pathname.replace(/index\.html$/i, '') : '';
  const custom = (safeGetItem(CUSTOM_BASE_KEY) || '').trim().split('#')[0];
  if (/^https:\/\//i.test(custom) && !(own && custom === M7_PUBLIC_BASE_URL)) return custom;
  return own || M7_PUBLIC_BASE_URL;
}

// คืนเฉพาะลิงก์ที่เครื่องอื่นเปิดได้จริง (#s= / #project= เปิดได้แค่เครื่องผู้สร้าง จึงไม่ใช้แชร์)
function getFallbackShareUrl() {
  if (currentCloudCode) return getEffectiveBaseUrl() + m7PackSignedHash('#g=', currentCloudCode);
  return '';
}

function ensureShareUrlDisplayed(forceFallback) {
  const inp = document.getElementById('shareUrlInput');
  if (!inp) return;
  const val = (inp.value || '').trim();
  if (!val || val.startsWith('กำลัง') || forceFallback) {
    inp.value = getFallbackShareUrl();
  }
}

function generateShortSlug() {
  const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  const limit = 256 - (256 % chars.length);
  let slug = '';
  if (window.crypto && window.crypto.getRandomValues) {
    while (slug.length < 9) {
      const bytes = new Uint8Array(24);
      window.crypto.getRandomValues(bytes);
      for (let i = 0; i < bytes.length && slug.length < 9; i++) {
        if (bytes[i] < limit) slug += chars[bytes[i] % chars.length];
      }
    }
    return slug;
  }
  for (let i = 0; i < 9; i++) slug += chars[Math.floor(Math.random() * chars.length)];
  return slug;
}

function computeExpiryTimestamp(mode) {
  const now = Date.now();
  if (mode === '1m') return now + 60000;
  if (mode === '1d') return now + 86400000;
  if (mode === '1y') return now + 365 * 86400000;
  return 0;
}
function getExpiryLabel(mode) {
  if (mode === '1m') return '⚡ 1 นาที';
  if (mode === '1d') return '⏳ 1 วัน';
  if (mode === '1y') return '📅 1 ปี';
  return '♾️ ถาวร';
}
function formatExpiryDate(ts) {
  if (!ts || ts === 0) return 'ถาวร (ไม่มีวันหมดอายุ)';
  return new Date(ts).toLocaleString('th-TH', { dateStyle: 'medium', timeStyle: 'short' });
}
function isLinkExpired(expiresAt) {
  if (!expiresAt || expiresAt === 0) return false;
  return Date.now() > Number(expiresAt);
}

async function onExpiryChanged() {
  if (Object.keys(currentFiles).length > 0) await saveAndGeneratePublicLink(false);
}

function m7SplitChunks(str, chunkSize) {
  const out = [];
  for (let i = 0; i < str.length; i += chunkSize) out.push(str.slice(i, i + chunkSize));
  return out;
}

async function m7UploadSingleChunkWithRetry(chunkStr, retries) {
  const maxRetries = retries || 2;
  const providers = [
    async () => {
      const res = await m7Fetch('https://bytebin.lucko.me/post', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        body: chunkStr
      }, 8000);
      if (!res.ok) throw new Error('bytebin');
      const data = await res.json();
      if (!data || !data.key) throw new Error('no key');
      return '2' + data.key;
    },
    async () => {
      const res = await m7Fetch('https://dpaste.com/api/v2/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ content: chunkStr, expiry_days: '365' }).toString()
      }, 8000);
      if (!res.ok) throw new Error('dpaste');
      const m = (await res.text()).trim().match(/dpaste\.com\/([A-Za-z0-9]+)/);
      if (!m) throw new Error('no match');
      return '3' + m[1];
    }
  ];
  for (let attempt = 0; attempt < maxRetries; attempt++) {
    const winner = await new Promise((resolve) => {
      let settled = false;
      let left = providers.length;
      providers.forEach((fn) => {
        fn().then((code) => {
          if (!settled && code) { settled = true; resolve(code); }
        }).catch(() => {
          if (--left === 0 && !settled) resolve(null);
        });
      });
    });
    if (winner) return winner;
    await new Promise(r => setTimeout(r, 120 * (attempt + 1)));
  }
  return null;
}

async function m7MapPool(items, concurrency, workerFn) {
  const results = new Array(items.length);
  let cursor = 0;
  async function runner() {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await workerFn(items[idx], idx);
    }
  }
  const workers = [];
  for (let i = 0; i < Math.min(concurrency, items.length); i++) workers.push(runner());
  await Promise.all(workers);
  return results;
}

async function m7FetchSingleChunk(cloudCode) {
  const clean = (cloudCode || '').trim();
  const provider = clean.charAt(0);
  const remoteId = clean.slice(1);
  const urls = {
    '2': 'https://bytebin.lucko.me/' + encodeURIComponent(remoteId),
    '3': 'https://dpaste.com/' + encodeURIComponent(remoteId) + '.txt',
    '4': 'https://paste.rs/' + encodeURIComponent(remoteId)
  };
  if (!urls[provider]) throw new Error('ไม่รองรับรหัสชิ้นส่วน');
  const res = await m7Fetch(urls[provider], {}, 15000);
  if (!res.ok) throw new Error('ไม่พบข้อมูลบน Cloud');
  return (await res.text()).trim();
}

async function m7UploadLargePayloadChunked(payloadObj) {
  const rawJson = JSON.stringify(payloadObj);
  if (rawJson.length > M7_MAX_PAYLOAD_BYTES) return null;
  const compressed = await m7CompressPayloadSmart(rawJson);

  if (compressed.length <= M7_CHUNK_SIZE) {
    const single = await m7UploadSingleChunkWithRetry(compressed, 3);
    if (single) return single;
  }

  const parts = m7SplitChunks(compressed, M7_CHUNK_SIZE);
  if (parts.length > 96) return null;
  const partCodes = await m7MapPool(parts, M7_UPLOAD_CONCURRENCY, async (part) => {
    const code = await m7UploadSingleChunkWithRetry(part, 3);
    if (!code) throw new Error('chunk upload failed');
    return code;
  }).catch(() => null);
  if (!partCodes) return null;

  const manifest = JSON.stringify({ m7c: 3, total: partCodes.length, parts: partCodes });
  const manifestCode = await m7UploadSingleChunkWithRetry(manifest, 3);
  return manifestCode ? ('m' + manifestCode) : null;
}

const m7CloudCache = new Map();
async function m7FetchCloudPayloadSmart(cloudCode) {
  const clean = (cloudCode || '').trim();
  if (m7CloudCache.has(clean)) return m7CloudCache.get(clean);
  if (clean.startsWith('m')) {
    const manifestRaw = await m7FetchSingleChunk(clean.slice(1));
    const manifest = JSON.parse(manifestRaw);
    if (!manifest || !Array.isArray(manifest.parts)) throw new Error('manifest เสียหาย');
    const chunks = await m7MapPool(manifest.parts, M7_UPLOAD_CONCURRENCY, async (code) => {
      return await m7FetchSingleChunk(code);
    });
    const joined = chunks.join('');
    return JSON.parse(await m7DecompressPayloadSmart(joined));
  }
  const compressed = await m7FetchSingleChunk(clean);
  const parsed = JSON.parse(await m7DecompressPayloadSmart(compressed)); m7CloudCache.set(clean, parsed); return parsed;
}

async function uploadToCrossDeviceCloud(payloadObj) {
  const rawJson = JSON.stringify(payloadObj);
  if (rawJson.length > 16 * 1024 * 1024) return null;
  return await m7UploadLargePayloadChunked(payloadObj);
}

async function fetchFromCrossDeviceCloud(cloudCode) {
  return await m7FetchCloudPayloadSmart(cloudCode);
}

async function m7OptimizeImagesInFiles(filesMap, maxWidth, quality) {
  const limitW = maxWidth || 1280;
  const q = quality || 0.75;
  const out = {};
  for (const k of Object.keys(filesMap || {})) {
    const f = filesMap[k];
    if (!f || !f.isBinary || !f.dataUrl || !/^data:image\/(png|jpe?g|webp)/i.test(f.dataUrl)) {
      out[k] = f;
      continue;
    }
    if (f.dataUrl.length < 300000 || typeof document === 'undefined') {
      out[k] = f;
      continue;
    }
    try {
      const img = await new Promise((res, rej) => {
        const im = new Image();
        im.onload = () => res(im);
        im.onerror = rej;
        im.src = f.dataUrl;
      });
      const scale = Math.min(1, limitW / (img.width || limitW));
      const w = Math.max(1, Math.round((img.width || limitW) * scale));
      const h = Math.max(1, Math.round((img.height || limitW) * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);
      const webp = canvas.toDataURL('image/webp', q);
      const chosen = (webp.length < f.dataUrl.length) ? webp : f.dataUrl;
      out[k] = Object.assign({}, f, { dataUrl: chosen, mime: chosen.startsWith('data:image/webp') ? 'image/webp' : f.mime });
    } catch (e) {
      out[k] = f;
    }
  }
  return out;
}

async function saveAndGeneratePublicLink(silent) {
  if (window.__m7LinkSaving) return;
  if (!Object.keys(currentFiles).length) return showToast('❌ ยังไม่มีไฟล์ในโปรเจกต์');

  if (!currentProjectId) currentProjectId = 'proj-' + Date.now();
  if (!currentShortSlug) currentShortSlug = generateShortSlug();

  const updateBtn = document.getElementById('updateLinkBtn');
  const urlInput = document.getElementById('shareUrlInput');
  const modeTag = document.getElementById('linkModeTag');
  const previousUrl = (urlInput.value || '').trim() || getFallbackShareUrl();
  const expiryMode = document.getElementById('linkExpirySelect').value || 'perm';
  const expiresAt = computeExpiryTimestamp(expiryMode);

  window.__m7LinkSaving = true;
  updateBtn.disabled = true;
  urlInput.value = previousUrl;

  const baseUrl = getEffectiveBaseUrl();
  const engineMode = safeGetItem(LINK_MODE_KEY) || 'cloud-short';
  const payloadObj = {
    n: currentProjectName, f: currentFiles, e: expiresAt, m: expiryMode,
    o: getCreatorMeta().name, v: 2, updatedAt: new Date().toISOString()
  };

  let shareUrl = '';
  let linkSource = '';
  let nextCloudCode = currentCloudCode;

  try {
    let uploaded = null;
    if (!shareUrl && engineMode !== 'embed-self') {
      const rawBytes = new TextEncoder().encode(JSON.stringify(payloadObj)).length;
      if (rawBytes > 1500000) {
        payloadObj.f = await m7OptimizeImagesInFiles(payloadObj.f, 1280, 0.75);
      }
      uploaded = await uploadToCrossDeviceCloud(payloadObj);
      if (uploaded) {
        nextCloudCode = uploaded;
        shareUrl = baseUrl + m7PackSignedHash('#g=', uploaded);
        linkSource = uploaded.startsWith('m') ? 'Chunked Cloud Short Link' : 'Cloud Short Link';
        modeTag.className = 'link-mode-tag tag-cloud';
        modeTag.textContent = '☁️ ลิงก์สั้นเปิดได้ทุกเครื่อง • ' + getExpiryLabel(expiryMode);
      }
    }

    if (!shareUrl) {
      const optimizedFiles = await m7OptimizeImagesInFiles(payloadObj.f, 1024, 0.7);
      const compactObj = Object.assign({}, payloadObj, { f: optimizedFiles });
      const compressed = await m7CompressPayloadSmart(JSON.stringify(compactObj));
      if (compressed.length > M7_LINK_MAX_EMBED_CHARS) throw new Error('cloud upload failed');
      else {
        shareUrl = baseUrl + m7PackSignedHash('#c=', compressed);
        linkSource = 'Compressed Embedded Link';
        modeTag.className = 'link-mode-tag tag-public';
        modeTag.textContent = '📦 ลิงก์ฝังบีบอัด • ' + getExpiryLabel(expiryMode);
      }
    }

    currentCloudCode = nextCloudCode;
    urlInput.value = shareUrl;

    const record = {
      id: currentProjectId, slug: currentShortSlug, cloudCode: nextCloudCode,
      name: currentProjectName, files: currentFiles, shareUrl,
      expiryMode, expiresAt, linkSource, updatedAt: new Date().toISOString()
    };
    markLinkAsSiteGenerated(shareUrl);
    await saveProjectToDB(record);
    syncProjectToAccount(record);
    await refreshSavedCount();

    try {
      const hashPart = shareUrl.includes('#') ? shareUrl.slice(shareUrl.indexOf('#')) : '';
      if (hashPart && window.location.protocol.startsWith('http')) history.replaceState(null, '', hashPart);
    } catch (e) {}

    if (!silent) showToast('✅ อัปเดตลิงก์สำเร็จ (' + linkSource + ')');
  } catch (e) {
    // ไม่สร้างลิงก์ปลอมที่เครื่องอื่นเปิดไม่ได้
    urlInput.value = previousUrl;
    modeTag.className = 'link-mode-tag tag-temp';
    modeTag.textContent = previousUrl ? '⚠️ อัปเดตไม่สำเร็จ (ลิงก์ยังเป็นเวอร์ชันเก่า)' : '⚠️ สร้างลิงก์ไม่สำเร็จ';
    showToast('⚠️ อัปโหลดขึ้น Cloud ไม่สำเร็จ กรุณากด "บันทึก & อัปเดตลิงก์" อีกครั้ง');
  } finally {
    window.__m7LinkSaving = false;
    updateBtn.disabled = false;
    ensureShareUrlDisplayed(false);
  }
}

function copyShareUrl() {
  ensureShareUrlDisplayed(false);
  const inp = document.getElementById('shareUrlInput');
  if (!inp.value) return showToast('⚠️ ยังไม่มีลิงก์ กดบันทึก & อัปเดตลิงก์ก่อน');
  if (navigator.clipboard?.writeText) navigator.clipboard.writeText(inp.value).then(() => showToast('📋 คัดลอกลิงก์เรียบร้อย!')).catch(() => { inp.select(); document.execCommand('copy'); showToast('📋 คัดลอกลิงก์แล้ว!'); });
  else { inp.select(); document.execCommand('copy'); showToast('📋 คัดลอกลิงก์แล้ว!'); }
}

async function shareViaSystem() {
  ensureShareUrlDisplayed(false);
  const url = document.getElementById('shareUrlInput').value;
  if (!url) return copyShareUrl();
  if (navigator.share) { try { await navigator.share({ title: currentProjectName + ' - M7 ค่าย', url }); return; } catch (e) {} }
  copyShareUrl();
}

function saveShareSettings() {
  const baseVal = document.getElementById('customBaseUrlInput').value.trim();
  const modeVal = document.getElementById('linkEngineModeSelect').value;
  if (baseVal) safeSetItem(CUSTOM_BASE_KEY, baseVal); else safeRemoveItem(CUSTOM_BASE_KEY);
  safeSetItem(LINK_MODE_KEY, modeVal);
  const apiVal = document.getElementById('customApiUrlInput').value.trim();
  if (apiVal) safeSetItem(CUSTOM_API_KEY, apiVal); else safeRemoveItem(CUSTOM_API_KEY);
  closeModal('shareOptionsModal');
  showToast('✅ บันทึกการตั้งค่าลิงก์แล้ว');
  if (Object.keys(currentFiles).length) saveAndGeneratePublicLink(false);
}

function clearShareSettings() { safeRemoveItem(CUSTOM_BASE_KEY); safeRemoveItem(LINK_MODE_KEY); showToast('ล้างค่าแล้ว'); }

async function loadFromCloudShortCode(rawCloudCode) {
  showLoading(true, '☁️ กำลังเปิดหน้าเว็บ M7 ค่าย...');
  try {
    const unpacked = m7UnpackSignedHash(rawCloudCode);
    if (!unpacked.valid) throw new Error('404');
    const cloudCode = unpacked.code;
    if (isLinkRevoked({ cloudCode, hash: '#g=' + cloudCode })) throw new Error('404');
    const data = await fetchFromCrossDeviceCloud(cloudCode);
    if (!data?.f || !Object.keys(data.f).length) throw new Error('EXIT');
    if (isLinkExpired(data.e)) throw new Error('EXIT');
    currentCloudCode = cloudCode; currentProjectName = data.n || 'm7-web'; currentFiles = data.f;
    document.body.classList.add('shared-mode'); runActiveFileNow(); showLoading(false);
  } catch (e) { showLoading(true, '', '❌ ' + e.message); }
}

async function loadFromShortSlug(rawSlug) {
  const unpacked = m7UnpackSignedHash(rawSlug);
  if (!unpacked.valid) { showLoading(true, '', '404'); return; }
  const slug = unpacked.code;
  if (isLinkRevoked({ slug, hash: '#s=' + slug })) { showLoading(true, '', '404'); return; }
  const rec = await getProjectBySlug(slug);
  if (!rec?.files || !Object.keys(rec.files).length) { showLoading(true, '', 'EXIT'); return; }
  currentProjectId = rec.id; currentShortSlug = slug; currentProjectName = rec.name; currentFiles = rec.files;
  document.body.classList.add('shared-mode'); runActiveFileNow(); showLoading(false);
}

async function loadFromCompressedHash(rawEncoded) {
  try {
    const unpacked = m7UnpackSignedHash(rawEncoded);
    if (!unpacked.valid) throw new Error('404');
    const encoded = unpacked.code;
    if (isLinkRevoked({ hash: '#c=' + encoded })) throw new Error('404');
    const data = JSON.parse(await m7DecompressPayloadSmart(encoded));
    currentProjectName = data.n || 'm7-web'; currentFiles = data.f || {};
    if (!Object.keys(currentFiles).length) throw new Error('EXIT');
    document.body.classList.add('shared-mode'); runActiveFileNow(); showLoading(false);
  } catch (e) { showLoading(true, '', '❌ ' + e.message); }
}

async function loadFromPublicShareHash(encoded) { await loadFromCompressedHash(encoded.replace(/^lz_/, 'l')); }
async function loadFromLocalProject(id) { await loadFromShortSlug(id); }
