// =========================================================================
// js/preview.js — รวมไฟล์ (Bundler), Virtual File System (VFS) และ Live Preview
// =========================================================================
function isServerOrConfigFile(path) {
  return /(server|api|backend|config|docker|package\.json|composer\.json|\.env|Procfile|nginx|htaccess|\.py|\.php|\.go|\.rb|\.sh)$/i.test(path);
}

function collectAllProjectSnapshot(filesMap) {
  const snapshot = {};
  const keys = Object.keys(filesMap || {});
  for (const k of keys) {
    const f = filesMap[k] || {};
    snapshot[k] = {
      text: typeof f.text === 'string' ? f.text : '',
      dataUrl: typeof f.dataUrl === 'string' ? f.dataUrl : '',
      mime: f.mime || getMimeType(k),
      isBinary: !!f.isBinary,
      isServerSupport: isServerOrConfigFile(k)
    };
  }
  return snapshot;
}

function buildBundledHtml(filesMap) {
  const allSnapshot = collectAllProjectSnapshot(filesMap);
  const keys = Object.keys(allSnapshot);
  if (!keys.length) return '<!DOCTYPE html><html><body style="background:#0f172a;color:#94a3b8;font-family:sans-serif;padding:32px;">ไม่มีไฟล์สำหรับรัน</body></html>';

  const htmlKey = (selectedPath && selectedPath.toLowerCase().endsWith('.html') && allSnapshot[selectedPath])
    ? selectedPath
    : (keys.find(k => k.toLowerCase() === 'index.html') || keys.find(k => k.toLowerCase().endsWith('.html')) || keys[0]);

  const targetObj = allSnapshot[htmlKey];
  let doc = '';
  if (targetObj.isBinary && targetObj.dataUrl) {
    doc = '<!DOCTYPE html><html><body style="margin:0;display:flex;align-items:center;justify-content:center;min-height:100vh;background:#0f172a;"><img src="' + targetObj.dataUrl + '" style="max-width:100%;height:auto;" /></body></html>';
  } else if (/\.html?$/i.test(htmlKey)) {
    doc = targetObj.text || '';
  } else {
    doc = '<!DOCTYPE html><html><body style="background:#0f172a;color:#f8fafc;font-family:monospace;padding:24px;"><h3>' + escapeHtml(htmlKey) + '</h3><pre>' + escapeHtml(targetObj.text || '') + '</pre></body></html>';
  }

  const baseDir = htmlKey.includes('/') ? htmlKey.slice(0, htmlKey.lastIndexOf('/') + 1) : '';
  const resolveAsset = (ref) => {
    const clean = String(ref || '').split('?')[0].split('#')[0].replace(/^\.\//, '');
    const candidates = [clean, baseDir + clean];
    for (const c of candidates) {
      if (allSnapshot[c]) {
        if (allSnapshot[c].isBinary && allSnapshot[c].dataUrl) return allSnapshot[c].dataUrl;
        if (typeof allSnapshot[c].text === 'string') {
          return 'data:' + (allSnapshot[c].mime || getMimeType(c)) + ';charset=utf-8,' + encodeURIComponent(allSnapshot[c].text);
        }
      }
    }
    return null;
  };

  // Pull & inline ALL CSS files
  const usedCss = new Set();
  doc = doc.replace(/<link[^>]+href=["']([^"']+)["'][^>]*>/gi, (m, href) => {
    if (/^(https?:|data:|blob:|\/\/)/i.test(href)) return m;
    const key = href.replace(/^\.\//, '');
    const cssObj = allSnapshot[key] || allSnapshot[baseDir + key];
    if (cssObj && typeof cssObj.text === 'string') {
      usedCss.add(key);
      return '<style data-m7-file="' + escapeHtml(key) + '">' + cssObj.text + '</style>';
    }
    return m;
  });
  for (const k of keys) {
    if (k.toLowerCase().endsWith('.css') && !usedCss.has(k) && allSnapshot[k].text) {
      doc += '\n<style data-m7-file="' + escapeHtml(k) + '">' + allSnapshot[k].text + '</style>';
    }
  }

  // Pull & inline ALL JS files
  const usedJs = new Set();
  doc = doc.replace(/<script[^>]+src=["']([^"']+)["'][^>]*><\/script>/gi, (m, src) => {
    if (/^(https?:|data:|blob:|\/\/)/i.test(src)) return m;
    const key = src.replace(/^\.\//, '');
    const jsObj = allSnapshot[key] || allSnapshot[baseDir + key];
    if (jsObj && typeof jsObj.text === 'string') {
      usedJs.add(key);
      return '<script data-m7-file="' + escapeHtml(key) + '">' + jsObj.text + '<\/script>';
    }
    return m;
  });
  for (const k of keys) {
    if (k.toLowerCase().endsWith('.js') && !isServerOrConfigFile(k) && !usedJs.has(k) && allSnapshot[k].text) {
      doc += '\n<script data-m7-file="' + escapeHtml(k) + '">' + allSnapshot[k].text + '<\/script>';
    }
  }

  // Resolve relative media/assets
  doc = doc.replace(/(src=["'])([^"']+)(["'])/gi, (m, pre, val, post) => {
    if (/^(https?:|data:|blob:|\/\/)/i.test(val)) return m;
    const resolved = resolveAsset(val);
    return resolved ? (pre + resolved + post) : m;
  });

  // Virtual File System (VFS) + fetch/XHR interceptor
  const serverFiles = keys.filter(k => allSnapshot[k].isServerSupport);
  const vfsPayload = {};
  for (const k of keys) {
    const entry = allSnapshot[k];
    vfsPayload[k] = {
      mime: entry.mime || getMimeType(k),
      isBinary: !!entry.isBinary,
      isServerSupport: !!entry.isServerSupport,
      text: entry.isBinary ? '' : (entry.text || ''),
      dataUrl: entry.isBinary ? (entry.dataUrl || '') : ''
    };
  }
  const safeJson = (obj) => JSON.stringify(obj).replace(/<\//g, '<\\/');
  const vfsScript = `<script id="m7-vfs-interceptor">(function(){
    var VFS = ${safeJson(vfsPayload)};
    window.__M7_PROJECT_FILES__ = {};
    window.__M7_SERVER_FILES__ = ${safeJson(serverFiles)};
    Object.keys(VFS).forEach(function(k){
      window.__M7_PROJECT_FILES__[k] = { mime: VFS[k].mime, isBinary: VFS[k].isBinary, isServerSupport: VFS[k].isServerSupport };
    });
    function resolveVfs(url){
      if (!url) return null;
      var s = String(url).trim();
      if (/^(https?:|data:|blob:|mailto:|tel:|javascript:)/i.test(s)) return null;
      var clean = s.split('?')[0].split('#')[0].replace(/^\.\//, '').replace(/^\/+/, '');
      if (!clean) return null;
      if (VFS[clean]) return VFS[clean];
      var low = clean.toLowerCase();
      var base = low.split('/').pop();
      var keys = Object.keys(VFS);
      for (var i = 0; i < keys.length; i++) {
        var kl = keys[i].toLowerCase();
        if (kl === low || kl.endsWith('/' + low)) return VFS[keys[i]];
      }
      for (var j = 0; j < keys.length; j++) {
        if (keys[j].toLowerCase().split('/').pop() === base) return VFS[keys[j]];
      }
      return null;
    }
    var origFetch = window.fetch ? window.fetch.bind(window) : null;
    if (origFetch) {
      window.fetch = function(input, init){
        var rawUrl = (typeof input === 'string') ? input : (input && input.url ? input.url : '');
        var hit = resolveVfs(rawUrl);
        if (hit) {
          if (hit.isBinary && hit.dataUrl) return origFetch(hit.dataUrl);
          return Promise.resolve(new Response(hit.text, {
            status: 200,
            statusText: 'OK',
            headers: { 'Content-Type': (hit.mime || 'text/plain') + '; charset=utf-8' }
          }));
        }
        return origFetch(input, init);
      };
    }
    var OrigXHR = window.XMLHttpRequest;
    if (OrigXHR) {
      var origOpen = OrigXHR.prototype.open;
      var origSend = OrigXHR.prototype.send;
      OrigXHR.prototype.open = function(method, url, async){
        this.__m7Url = url;
        this.__m7Hit = resolveVfs(url);
        return origOpen.apply(this, arguments);
      };
      OrigXHR.prototype.send = function(body){
        var self = this;
        if (self.__m7Hit && !self.__m7Hit.isBinary) {
          var txt = self.__m7Hit.text || '';
          setTimeout(function(){
            try {
              Object.defineProperty(self, 'readyState', { value: 4, configurable: true });
              Object.defineProperty(self, 'status', { value: 200, configurable: true });
              Object.defineProperty(self, 'responseText', { value: txt, configurable: true });
              Object.defineProperty(self, 'response', { value: txt, configurable: true });
              if (typeof self.onreadystatechange === 'function') self.onreadystatechange();
              if (typeof self.onload === 'function') self.onload();
            } catch (e) {}
          }, 0);
          return;
        }
        return origSend.apply(this, arguments);
      };
    }
  })();<\/script>`;

  if (/<head[^>]*>/i.test(doc)) {
    doc = doc.replace(/<head[^>]*>/i, function(m){ return m + '\n' + vfsScript; });
  } else {
    doc = vfsScript + '\n' + doc;
  }

  doc = doc.replace(/<head[^>]*>/i, function(m){ return m + "\n" + `<script id="m7-runtime-guard">(function(){
  window.addEventListener('error', function(e){
    console.warn('[M7 Runtime]', e && e.message ? e.message : e);
  });
  window.addEventListener('unhandledrejection', function(e){
    console.warn('[M7 Promise]', e && e.reason ? e.reason : e);
  });
})();<\/script>`; });
  return doc;
}

function runActiveFileNow() {
  const frame = document.getElementById('previewFrame');
  let verifiedSnapshot = null;
  let bundled = '';
  for (let pass = 1; pass <= 3; pass++) {
    verifiedSnapshot = collectAllProjectSnapshot(currentFiles);
    bundled = buildBundledHtml(verifiedSnapshot);
  }
  const totalCount = Object.keys(verifiedSnapshot || {}).length;
  const serverCount = Object.keys(verifiedSnapshot || {}).filter(k => verifiedSnapshot[k].isServerSupport).length;
  if (lastLiveBlobUrl) try { URL.revokeObjectURL(lastLiveBlobUrl); } catch (e) {}
  lastLiveBlobUrl = URL.createObjectURL(new Blob([bundled], { type:'text/html;charset=utf-8' }));
  frame.removeAttribute('srcdoc');
  frame.src = lastLiveBlobUrl;
  window.__M7_LAST_RUN_CHECK = { passes: 3, totalFiles: totalCount, serverFiles: serverCount, at: Date.now() };
}

function downloadStandaloneHtml() {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([buildBundledHtml(currentFiles)], { type:'text/html;charset=utf-8' }));
  a.download = currentProjectName + '-live.html';
  a.click();
}

function openInNewTab() {
  const url = document.getElementById('shareUrlInput').value;
  window.open(url && url.startsWith('http') ? url : lastLiveBlobUrl, '_blank');
}

function setPreviewDevice(mode) {
  const frame = document.getElementById('previewFrame');
  frame.classList.remove('device-mobile', 'device-tablet');
  if (mode === 'mobile') frame.classList.add('device-mobile');
  if (mode === 'tablet') frame.classList.add('device-tablet');
}
