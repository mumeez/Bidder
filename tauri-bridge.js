/* ════════════════════════════════════════════════════════════════
   Tauri Bridge — Native file operations for desktop app
   Uses Tauri v2 global APIs (withGlobalTauri: true) and falls back
   to browser APIs when running outside Tauri.
   ════════════════════════════════════════════════════════════════ */

const MAX_TAURI_ATTACHMENT_BYTES = 5 * 1024 * 1024; // 5 MB per file

const MIME_BY_EXT = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  txt: 'text/plain',
  csv: 'text/csv',
};

function getTauriPlugins() {
  if (typeof window === 'undefined' || !window.__TAURI__) return null;
  const dialog = window.__TAURI__.dialog;
  const fs = window.__TAURI__.fs;
  if (!dialog || !fs) return null;
  return { dialog, fs };
}

function isTauri() {
  return getTauriPlugins() !== null;
}

function uint8ToBase64(bytes) {
  const chunkSize = 0x8000;
  const parts = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize)));
  }
  return btoa(parts.join(''));
}

async function tauriSaveFile(defaultName, contents, mimeType) {
  const tauri = getTauriPlugins();
  if (tauri) {
    const filters = [
      { name: 'HTML file', extensions: ['html', 'htm'] },
      { name: 'Markdown', extensions: ['md'] },
      { name: 'JSON', extensions: ['json'] },
      { name: 'All files', extensions: ['*'] },
    ];
    const path = await tauri.dialog.save({
      defaultPath: defaultName,
      filters,
    });
    if (path) {
      await tauri.fs.writeTextFile(path, contents);
      return path;
    }
    return null;
  }

  // Browser fallback — download via Blob URL
  const blob = new Blob([contents], { type: (mimeType || 'text/plain') + ';charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = defaultName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return defaultName;
}

async function tauriOpenFile() {
  const tauri = getTauriPlugins();
  if (!tauri) return null;

  const path = await tauri.dialog.open({
    multiple: false,
    filters: [{ name: 'JSON Backup', extensions: ['json'] }],
  });
  if (!path) return null;

  const contents = await tauri.fs.readTextFile(path);
  try {
    return JSON.parse(contents);
  } catch (err) {
    throw new Error('Selected backup file is not valid JSON.');
  }
}

async function tauriOpenAttachments() {
  const tauri = getTauriPlugins();
  if (!tauri) return null;

  const paths = await tauri.dialog.open({
    multiple: true,
    filters: [
      {
        name: 'Images & Documents',
        extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'pdf', 'doc', 'docx', 'txt', 'csv'],
      },
    ],
  });
  if (!paths) return [];

  const pathList = Array.isArray(paths) ? paths : [paths];
  const results = [];
  for (const path of pathList) {
    const name = path.split('/').pop() || path.split('\\').pop() || 'attachment';
    if (typeof tauri.fs.stat === 'function') {
      const meta = await tauri.fs.stat(path);
      if (meta && typeof meta.size === 'number' && meta.size > MAX_TAURI_ATTACHMENT_BYTES) {
        throw new Error(`${name} exceeds the 5 MB attachment limit.`);
      }
    }
    const data = await tauri.fs.readFile(path);
    const bytes = new Uint8Array(data);
    if (bytes.length > MAX_TAURI_ATTACHMENT_BYTES) {
      throw new Error(`${name} exceeds the 5 MB attachment limit.`);
    }
    const ext = (name.split('.').pop() || '').toLowerCase();
    const mime = MIME_BY_EXT[ext] || 'application/octet-stream';
    const base64 = uint8ToBase64(bytes);
    results.push({
      id: Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6),
      name,
      type: mime,
      data: `data:${mime};base64,${base64}`,
      size: bytes.length,
    });
  }
  return results;
}
