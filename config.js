// =========================================================================
// js/config.js — ค่าคงที่ ตัวแปรหลัก และ helper พื้นฐาน
// =========================================================================
const memoryStorage = {};
function safeGetItem(key) { try { return localStorage.getItem(key); } catch (e) { return memoryStorage[key] || null; } }
function safeSetItem(key, val) { try { localStorage.setItem(key, val); } catch (e) { memoryStorage[key] = val; } }
function safeRemoveItem(key) { try { localStorage.removeItem(key); } catch (e) { delete memoryStorage[key]; } }

// Global App State
let currentFiles = {};
let selectedPath = null;
let currentProjectId = null;
let currentShortSlug = null;
let currentCloudCode = null;
let currentProjectName = 'm7-project';
let isEditing = false;
let inMemoryProjects = [];
let lastLiveBlobUrl = null;
let m7PendingLinkLoader = null;
let m7VaultUnlockedCache = null;

// Constants
const M7_OWNER_HASH = '9afdba53479667bae988a055eb76834e87936457839736a7262b42399c0b1aca';
const M7_AUTH_SESSION_KEY = 'm7_owner_verified_v1';
const M7_OWN_LINKS_KEY = 'm7_generated_links_v1';
const M7_REVOKED_LINKS_KEY = 'm7_revoked_links_v1';
const M7_DEV_ROLE_KEY = 'm7_dev_rights_v1';
const M7_VAULT_KEY = 'm7_file_vault_v2';

const DB_NAME = 'M7CampSandboxV14DB';
const STORE_NAME = 'projects';
const ACCOUNT_KEY = 'zipsandbox_user_account';
const CUSTOM_BASE_KEY = 'zipsandbox_custom_base_url';
const LINK_MODE_KEY = 'zipsandbox_link_engine_mode_v14';
const CUSTOM_API_KEY = 'zipsandbox_custom_api_url';
const GUI_PREFS_KEY = 'zipsandbox_gui_prefs_m7';
const M7_CONNECTORS_KEY = 'm7_connected_sites_v1';
const M7_ACTIVE_CONNECTOR_KEY = 'm7_active_site_v1';
const M7_CONNECTOR_TOKEN_PREFIX = 'm7_site_token_';
const M7_API_AUTO_KEY = 'm7_api_auto_connect_v1';

const M7_LINK_MAX_EMBED_CHARS = 2400; // Strictly keep URLs short; never dump MBs into hash
const M7_MAX_PAYLOAD_BYTES = 64 * 1024 * 1024;
const M7_CHUNK_SIZE = 1200000;
const M7_UPLOAD_CONCURRENCY = 8;

const defaultGuiPrefs = { theme: 'midnight', accent: 'indigo', radius: 10, fontSize: 13, brandTitle: 'M7 ค่าย' };

function isNonHttpOrigin() { return window.location.protocol !== 'http:' && window.location.protocol !== 'https:'; }

function getMimeType(name) {
  const ext = name.split('.').pop().toLowerCase();
  return ({ html:'text/html', htm:'text/html', css:'text/css', js:'application/javascript', mjs:'application/javascript', json:'application/json', png:'image/png', jpg:'image/jpeg', jpeg:'image/jpeg', gif:'image/gif', webp:'image/webp', svg:'image/svg+xml', ico:'image/x-icon', woff:'font/woff', woff2:'font/woff2', xml:'application/xml', txt:'text/plain', md:'text/markdown' })[ext] || 'text/plain';
}

function escapeHtml(str) { return String(str || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }

async function m7Fetch(url, options, timeoutMs) {
  const target = new URL(url, window.location.href);
  if (target.protocol !== 'https:' && target.hostname !== 'localhost' && target.hostname !== '127.0.0.1') {
    throw new Error('อนุญาตเฉพาะ HTTPS');
  }
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const opts = Object.assign({}, options || {});
  if (controller) opts.signal = controller.signal;
  let timer = null;
  try {
    if (controller) timer = setTimeout(() => controller.abort(), Math.max(3000, timeoutMs || 15000));
    return await fetch(target.href, opts);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function m7ValidatePublicUrl(value) {
  try {
    const u = new URL(String(value || '').trim());
    const host = (u.hostname || '').toLowerCase();
    if (u.protocol !== 'https:' || !host || u.username || u.password) return false;
    if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host === '::1') return false;
    if (/^(10\.|127\.|192\.168\.|169\.254\.)/.test(host)) return false;
    return true;
  } catch (e) { return false; }
}

function m7ValidateProjectForSharing(files) {
  if (!files || typeof files !== 'object' || Array.isArray(files)) throw new Error('โครงสร้างไฟล์ไม่ถูกต้อง');
  const names = Object.keys(files);
  if (!names.length) throw new Error('โปรเจกต์ยังไม่มีไฟล์');
  let total = 0;
  for (const name of names) total += new TextEncoder().encode(files[name].text || files[name].dataUrl || '').length;
  return { count: names.length, bytes: total };
}

window.__M7_V6_READY__ = true;
