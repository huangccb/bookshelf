// API base URL
const API_BASE = '';
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// State
const state = {
  token: localStorage.getItem('token'),
  user: null,
  books: [],
  currentBook: null,
  viewMode: localStorage.getItem('viewMode') || 'grid',
  metaResults: [],
  readerSettings: loadReaderSettings(),
  history: [],
  historyTotal: 0,
  myBooks: [],
  myBooksTotal: 0,
  seriesList: [],
  importFiles: [],
  importBusy: false
};

// 封面文件预览用的临时 URL，切换文件时及时释放
let uploadCoverObjectUrl = '';
let editCoverObjectUrl = '';

// 读取阅读偏好，并迁移旧版主题名与行距数值
function loadReaderSettings() {
  const defaults = {
    fontSize: 20,
    lineHeight: 1.9,
    theme: 'paper',
    fontFamily: 'Noto Sans SC',
    imgScale: 100,
    margin: 'normal'
  };
  let saved = {};
  try {
    saved = JSON.parse(localStorage.getItem('readerSettings')) || {};
  } catch (e) {
    saved = {};
  }
  const settings = Object.assign({}, defaults, saved);
  if (settings.theme === 'light') settings.theme = 'white';
  if (settings.theme === 'sepia') settings.theme = 'paper';
  if (['white', 'paper', 'green', 'dark'].indexOf(settings.theme) < 0) settings.theme = 'paper';
  if (['narrow', 'normal', 'wide'].indexOf(settings.margin) < 0) settings.margin = 'normal';
  // 行距对齐到分段控件的三档
  const steps = [1.6, 1.9, 2.2];
  let nearest = steps[0];
  let best = Infinity;
  for (let i = 0; i < steps.length; i++) {
    const diff = Math.abs(steps[i] - settings.lineHeight);
    if (diff < best) { best = diff; nearest = steps[i]; }
  }
  settings.lineHeight = nearest;
  return settings;
}

// API helpers
async function api(path, options = {}) {
  const url = `${API_BASE}${path}`;
  const headers = { ...options.headers };
  if (state.token) headers['Authorization'] = `Bearer ${state.token}`;
  if (options.body && typeof options.body === 'object' && !(options.body instanceof FormData) && !(options.body instanceof ArrayBuffer)) {
    headers['Content-Type'] = 'application/json';
    options.body = JSON.stringify(options.body);
  }
  const res = await fetch(url, { ...options, headers });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch (e) { data = text; }
  if (!res.ok) {
    const error = (data && data.error) || res.statusText;
    throw new Error(error);
  }
  return data;
}

// 站内页面：登录与注册各自是独立页面（/login、/register），
// 主目录 / 即书籍页面，其余页面用 hash 路由
const PAGE_ROUTES = {
  '/login': '/login',
  '/register': '/register'
};

function navigate(path) {
  if (PAGE_ROUTES[path]) {
    window.location.href = PAGE_ROUTES[path];
    return;
  }
  // 书架就是主目录，地址保持干净
  window.location.hash = path === '/bookshelf' ? '' : path;
  render();
}

function leaveApp() {
  state.token = null;
  state.user = null;
  localStorage.removeItem('token');
}

function getRoute() {
  const raw = window.location.hash.replace('#', '');
  // 空 hash 或站内旧链接（#/bookshelf）都落到书籍页面
  const path = (!raw || raw === '/bookshelf') ? '/' : raw;
  const [clean, query] = path.split('?');
  return { path: clean, query };
}

function currentId() {
  return getRoute().path.split('/').pop();
}

// Render the current page
function render() {
  const app = document.getElementById('app');
  const { path } = getRoute();
  app.innerHTML = '';

  // 独立页面只在自己的网址上渲染，直接用 hash 访问就送回对应页面
  if (path === '/login' || path === '/register') {
    window.location.replace(PAGE_ROUTES[path]);
    return;
  }

  // 主目录与书籍相关页面需要登录，未登录转到登录页
  if (!state.token) {
    leaveApp();
    window.location.replace('/login');
    return;
  }

  switch (path) {
    case '/':
      renderBookshelf(app);
      break;
    case '/bookshelf':
      navigate('/');
      return;
    case '/upload':
      renderUpload(app);
      break;
    case '/import':
      renderImport(app);
      break;
    case '/reader':
      renderReader(app);
      break;
    case '/book':
      renderBookDetail(app);
      break;
    case '/edit':
      renderBookEdit(app);
      break;
    case '/account':
      renderAccount(app);
      break;
    default:
      if (path.startsWith('/reader/')) {
        renderReader(app);
      } else if (path.startsWith('/book/') || path.startsWith('/series/')) {
        renderBookDetail(app);
      } else if (path.startsWith('/edit/')) {
        renderBookEdit(app);
      } else {
        renderBookshelf(app);
      }
  }
}

function setAuth(data) {
  state.token = data.token;
  state.user = data.user;
  localStorage.setItem('token', data.token);
}

function logout() {
  leaveApp();
  window.location.href = '/login';
}

function showMsg(id, text, isError) {
  const el = document.getElementById(id);
  if (!el) return;
  el.innerHTML = `<div class="message ${isError ? 'error' : ''}">${escapeHtml(text)}</div>`;
}

function escapeHtml(text) {
  const div = document.createElement('div');
  div.textContent = text == null ? '' : text;
  return div.innerHTML;
}

function escapeAttr(text) {
  return String(text == null ? '' : text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeFilename(book) {
  return `${book.title}.${book.format}`.replace(/[^\u4e00-\u9fa5a-zA-Z0-9_\-.]/g, '_');
}

// 顶栏不提供后台入口：后台只通过 /admin 网址进入
function topBar() {
  return `
    <div class="top-bar">
      <a class="logo" href="/">
        <span class="logo-text">资源书架</span>
      </a>
      <div class="nav-links">
        ${userChip()}
        <a class="btn" href="/">书架</a>
        <a class="btn" href="#/import">批量导入</a>
        <a class="btn btn-primary" href="#/upload">上传书籍</a>
        <button class="btn btn-danger" onclick="logout()">退出</button>
      </div>
    </div>
  `;
}

// 用户名：账户没设过名字时退回邮箱前缀，保证按钮上总有字
function displayName(user) {
  const u = user || state.user;
  if (!u) return '读者';
  const name = String(u.name || '').trim();
  if (name) return name;
  return String(u.email || '').split('@')[0] || '读者';
}

// viewBox 描边的云朵，用作用户按钮与卡片装饰的图形母题
const CLOUD_ICON = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7.2 18h9.4a3.4 3.4 0 0 0 .5-6.76A4.6 4.6 0 0 0 8.6 10a3.6 3.6 0 0 0-1.4 8z"/></svg>`;

// 右上角的用户按钮：显示用户名，点击进入账户中心
function userChip() {
  const name = displayName();
  const initial = Array.from(name)[0] || '读';
  return `
    <a class="user-chip" href="#/account" title="${escapeAttr(name)}">
      ${CLOUD_ICON}
      <span class="user-chip-name">${escapeHtml(name)}</span>
      <span class="user-chip-initial" aria-hidden="true">${escapeHtml(initial)}</span>
    </a>
  `;
}

// ---------- 书架 ----------

// 把书按系列归并：一个系列 = 一个条目，封面固定使用第 1 卷
function buildEntries(books) {
  const seriesMap = new Map();
  const singles = [];
  books.forEach(book => {
    if (book.series) {
      if (!seriesMap.has(book.series)) seriesMap.set(book.series, []);
      seriesMap.get(book.series).push(book);
    } else {
      singles.push(book);
    }
  });

  const entries = [];
  seriesMap.forEach((vols, name) => {
    vols.sort((a, b) => (a.volume_number || 0) - (b.volume_number || 0));
    entries.push({
      type: 'series',
      name,
      books: vols,
      first: vols[0],
      cover: vols[0]
    });
  });
  singles.forEach(book => {
    entries.push({ type: 'single', name: book.title, books: [book], first: book, cover: book });
  });

  return entries.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hans-CN'));
}

// 系列书籍的显示名：系列名 + 卷数；单行本使用书名
function seriesVolumeTitle(book) {
  if (!book) return '';
  const series = String(book.series || '').trim();
  if (series) {
    const volume = Number(book.volume_number) || 0;
    return volume > 0 ? `${series} 第 ${volume} 卷` : series;
  }
  return String(book.title || '').trim();
}

// 封面：有图用图，没图用书名文字占位
function coverBlock(book, extraClass) {
  if (!book) return '';
  const cls = extraClass ? ' ' + extraClass : '';
  if (book.cover) {
    const version = encodeURIComponent(book.cover);
    return `<img class="book-cover-img${cls}" src="${API_BASE}/api/books/${book.id}/cover?v=${version}" alt="${escapeAttr(book.title)}" loading="lazy" />`;
  }
  return `<div class="book-cover-fallback${cls}">${escapeHtml(book.title)}</div>`;
}

function bookCard(entry) {
  const isSeries = entry.type === 'series';
  const count = entry.books.length;
  const first = entry.first;
  const metaParts = [first.author || '未知作者'];
  if (isSeries) {
    metaParts.push(count + ' 卷');
  } else if (first.volume_number) {
    metaParts.push('第 ' + first.volume_number + ' 卷');
  }
  const badge = isSeries ? `<span class="cover-badge">${count} 卷</span>` : '';
  return `
    <div class="book-card" onclick="navigate('/book/${first.id}')">
      <div class="book-cover">
        ${coverBlock(entry.cover)}
        ${badge}
      </div>
      <div class="book-title">${escapeHtml(entry.name)}</div>
      <div class="book-meta">${escapeHtml(metaParts.join(' · '))}</div>
    </div>
  `;
}

function toggleViewMode() {
  state.viewMode = state.viewMode === 'grid' ? 'list' : 'grid';
  localStorage.setItem('viewMode', state.viewMode);
  render();
}

function renderGridView(entries) {
  return `<div class="book-grid">${entries.map(bookCard).join('')}</div>`;
}

function renderListView(entries) {
  return `
    <div class="book-list">
      <div class="book-list-header">
        <span class="col-title">书名</span>
        <span class="col-author">作者</span>
        <span class="col-volume">卷册</span>
        <span class="col-format">格式</span>
        <span class="col-actions">操作</span>
      </div>
      ${entries.map(bookListRow).join('')}
    </div>
  `;
}

function bookListRow(entry) {
  const isSeries = entry.type === 'series';
  const first = entry.first;
  const count = entry.books.length;
  const formats = [...new Set(entry.books.map(b => b.format))].join(' / ');
  const volumeText = isSeries
    ? `${count} 卷`
    : (first.volume_number ? `第 ${first.volume_number} 卷` : '全一册');
  const actions = isSeries
    ? `<button class="btn btn-sm btn-primary" onclick="navigate('/book/${first.id}')">查看</button>`
    : `<button class="btn btn-sm btn-primary" onclick="navigate('/reader/${first.id}')">阅读</button>
       <button class="btn btn-sm" onclick="downloadBook('${first.id}', '${safeFilename(first)}')">下载</button>`;
  return `
    <div class="book-list-row">
      <span class="col-title" onclick="navigate('/book/${first.id}')">
        <span class="row-thumb">${coverBlock(entry.cover)}</span>
        <span class="row-title-text">${escapeHtml(entry.name)}</span>
      </span>
      <span class="col-author">${escapeHtml(first.author || '未知作者')}</span>
      <span class="col-volume">${volumeText}</span>
      <span class="col-format"><span class="book-format">${escapeHtml(formats)}</span></span>
      <span class="col-actions">${actions}</span>
    </div>
  `;
}

async function renderBookshelf(container) {
  container.innerHTML = topBar() + '<div class="container" id="bookshelf-container"><div class="loading"></div></div>';
  try {
    const books = await api('/api/books', { method: 'GET' });
    state.books = books;
    const containerEl = document.getElementById('bookshelf-container');
    if (books.length === 0) {
      containerEl.innerHTML = `
        <div class="empty-state">
          <h3>书架为空</h3>
          <p>点击上方「上传书籍」添加你的第一本藏书吧。</p>
          <a href="#/upload" class="btn btn-primary" style="margin-top:16px">上传书籍</a>
        </div>
      `;
      return;
    }

    const entries = buildEntries(books);
    const html = `
      <div class="bookshelf-header">
        <div class="bookshelf-title">
          <h2>藏书目录</h2>
          <span class="bookshelf-count">${entries.length} 部作品 · ${books.length} 个文件</span>
          <button class="btn btn-view-toggle" onclick="toggleViewMode()">
            ${state.viewMode === 'grid' ? '切换为列表' : '切换为网格'}
          </button>
        </div>
      </div>
      ${state.viewMode === 'list' ? renderListView(entries) : renderGridView(entries)}
    `;
    containerEl.innerHTML = html;
  } catch (err) {
    container.innerHTML = topBar() + `<div class="container"><div class="message error">加载失败：${escapeHtml(err.message)}</div></div>`;
    if (err.message.includes('未登录') || err.message.includes('过期')) {
      logout();
    }
  }
}

// ---------- 详情页 ----------

async function renderBookDetail(container) {
  const bookId = currentId();
  container.innerHTML = topBar() + '<div class="container"><div class="loading"></div></div>';
  try {
    const books = await api('/api/books', { method: 'GET' });
    state.books = books;
    const current = books.find(b => b.id === bookId);
    if (!current) {
      container.innerHTML = topBar() + '<div class="container"><div class="message error">书籍不存在</div></div>';
      return;
    }

    const isSeries = !!current.series;
    const volumes = isSeries
      ? books.filter(b => b.series === current.series).sort((a, b) => (a.volume_number || 0) - (b.volume_number || 0))
      : [current];
    const coverBook = current.cover ? current : (volumes.find(b => b.cover) || current);
    const title = isSeries ? seriesVolumeTitle(current) : current.title;

    const volumeRows = volumes.map(book => {
      const vol = book.volume_number ? `第 ${book.volume_number} 卷` : '全一册';
      const isActive = book.id === current.id;
      return `
        <div class="book-list-row${isActive ? ' active' : ''}" data-book-href="#/book/${book.id}">
          <span class="col-title">
            <span class="row-thumb">${coverBlock(book)}</span>
            <a class="row-title-text row-title-link" href="#/book/${book.id}">${escapeHtml(seriesVolumeTitle(book))}${isActive ? ' <span class="current-badge">当前</span>' : ''}</a>
          </span>
          <span class="col-author">${escapeHtml(book.author || '未知作者')}</span>
          <span class="col-volume">${vol}</span>
          <span class="col-format"><span class="book-format">${escapeHtml(book.format)}</span></span>
          <span class="col-actions">
            <button class="btn btn-primary btn-sm" onclick="navigate('/reader/${book.id}')">阅读</button>
            <button class="btn btn-sm" onclick="downloadBook('${book.id}', '${safeFilename(book)}')">下载</button>
          </span>
        </div>
      `;
    }).join('');

    container.innerHTML = topBar() + `
      <div class="container">
        <div class="detail-topbar">
          <button class="btn" onclick="navigate('/')">← 返回书架</button>
        </div>

        <div class="book-detail">
          <div class="book-detail-cover">${coverBlock(coverBook)}</div>
          <div class="book-detail-info">
            <h1 class="book-detail-title">${escapeHtml(title)}</h1>
            <p class="book-detail-author">${escapeHtml(current.author || '未知作者')}</p>
            <dl class="meta-list">
              <div><dt>出版年</dt><dd>${escapeHtml(current.publish_year || '—')}</dd></div>
              <div><dt>出版社</dt><dd>${escapeHtml(current.publisher || '—')}</dd></div>
              <div><dt>ISBN</dt><dd>${escapeHtml(current.isbn || '—')}</dd></div>
              <div><dt>系列</dt><dd>${escapeHtml(isSeries ? (current.series || '未命名系列') : '单行本')}
                ${isSeries && current.can_edit_series ? `<button class="btn btn-sm" onclick="openSeriesRename('${current.series_id}')">重命名系列</button>` : ''}
                ${current.can_edit ? `<button class="btn btn-sm" onclick="openSeriesMove('${current.id}')">调整系列</button>` : ''}
              </dd></div>
            </dl>
            <div class="book-detail-actions">
              <button class="btn btn-primary" onclick="navigate('/reader/${current.id}')">阅读</button>
              <button class="btn" onclick="downloadBook('${current.id}', '${safeFilename(current)}')">下载</button>
            </div>
            <div class="book-detail-desc">
              <h3>简介</h3>
              <p>${current.description ? escapeHtml(current.description) : '暂无简介，可在下方搜索或手动填写。'}</p>
            </div>
          </div>
        </div>

        <div class="panel">
          <div class="panel-title">${isSeries ? `系列卷册（${volumes.length}）` : '文件'}</div>
          <div class="book-list">
            <div class="book-list-header">
              <span class="col-title">书名</span>
              <span class="col-author">作者</span>
              <span class="col-volume">卷号</span>
              <span class="col-format">格式</span>
              <span class="col-actions">操作</span>
            </div>
            ${volumeRows}
          </div>
        </div>

        ${current.can_edit ? `
          <div class="detail-edit-bar">
            ${isSeries ? '<span class="detail-edit-hint">点击卷册切换当前书籍，再点「修改」编辑该卷。</span>' : ''}
            <button class="btn btn-primary" onclick="navigate('/edit/${current.id}')">修改</button>
          </div>
        ` : ''}
      </div>
    `;

    bindBookListRows();

  } catch (err) {
    container.innerHTML = topBar() + `<div class="container"><div class="message error">加载失败：${escapeHtml(err.message)}</div></div>`;
    if (err.message.includes('未登录') || err.message.includes('过期')) {
      logout();
    }
  }
}

// 系列详情页：点击卷册行切换当前书籍，底部的「修改」会编辑当前卷
function bindBookListRows() {
  document.querySelectorAll('.book-list-row[data-book-href]').forEach(row => {
    row.addEventListener('click', event => {
      if (event.target.closest('button, a, input, select, textarea')) return;
      navigate(row.dataset.bookHref.replace(/^#/, ''));
    });
  });
}

// 通用：检索元数据并渲染候选列表
async function searchMetadataList(query, resultsId, applyFn) {
  const box = document.getElementById(resultsId);
  if (!box) return;
  if (!query) {
    box.innerHTML = '<div class="message error">请先输入书名</div>';
    return;
  }
  box.innerHTML = '<div class="loading"></div>';
  try {
    const data = await api('/api/metadata/search?q=' + encodeURIComponent(query));
    state.metaResults = data.results || [];
    if (state.metaResults.length === 0) {
      box.innerHTML = '<div class="meta-empty">没有找到匹配的元数据，可手动填写。</div>';
      return;
    }
    box.innerHTML = state.metaResults.map(r => `
      <div class="meta-result" onclick="${applyFn}('${escapeAttr(r.id)}')">
        <div class="meta-result-cover">
          ${r.cover ? `<img src="${API_BASE}/api/metadata/cover?url=${encodeURIComponent(r.cover)}" alt="" loading="lazy" />` : ''}
        </div>
        <div class="meta-result-body">
          <div class="meta-result-title">${escapeHtml(r.title)}</div>
          <div class="meta-result-sub">${escapeHtml(r.author || '未知作者')} · ${escapeHtml(r.year || '年份未知')}</div>
        </div>
      </div>
    `).join('');
  } catch (err) {
    box.innerHTML = `<div class="message error">${escapeHtml(err.message)}</div>`;
  }
}

function searchMetadataForUpload() {
  const q = document.getElementById('title').value.trim();
  return searchMetadataList(q, 'upload-meta-results', 'applyMetadataToUpload');
}

async function applyMetadataToUpload(id) {
  const box = document.getElementById('upload-meta-results');
  box.innerHTML = '<div class="loading"></div>';
  try {
    const d = await api('/api/metadata/detail?id=' + encodeURIComponent(id));
    if (d.title) document.getElementById('title').value = d.title;
    document.getElementById('author').value = d.author || '';
    document.getElementById('publish_year').value = d.year || '';
    document.getElementById('publisher').value = d.publisher || '';
    document.getElementById('isbn').value = d.isbn || '';
    const seriesInput = document.getElementById('series');
    if (d.series) {
      seriesInput.value = d.series;
      seriesInput.title = d.series;
    }
    syncUploadTitleRequirement();
    if (d.description) document.getElementById('description').value = d.description;
    const urlInput = document.getElementById('cover_url');
    if (urlInput) urlInput.value = d.cover || '';
    refreshUploadCoverPreview();
    box.innerHTML = `<div class="meta-applied">已填入「${escapeHtml(d.title || '')}」的元数据${d.cover ? '与封面' : ''}，确认后点击「上传」。</div>`;
  } catch (err) {
    box.innerHTML = `<div class="message error">${escapeHtml(err.message)}</div>`;
  }
}

// 封面预览：本地文件优先，其次预览填写的图片地址
function coverPreviewHtml(src, label) {
  return `
    <div class="upload-cover-preview">
      <img src="${escapeAttr(src)}" alt="封面预览" />
      <span class="upload-cover-label">${escapeHtml(label)}</span>
    </div>
  `;
}

function revokeUploadCoverObjectUrl() {
  if (uploadCoverObjectUrl) {
    URL.revokeObjectURL(uploadCoverObjectUrl);
    uploadCoverObjectUrl = '';
  }
}

function refreshUploadCoverPreview() {
  const el = document.getElementById('upload-cover-preview');
  if (!el) return;
  revokeUploadCoverObjectUrl();

  const fileInput = document.getElementById('cover_file');
  const file = fileInput && fileInput.files && fileInput.files[0];
  if (file) {
    uploadCoverObjectUrl = URL.createObjectURL(file);
    el.innerHTML = coverPreviewHtml(uploadCoverObjectUrl, '本地封面（优先使用）');
    return;
  }

  const urlInput = document.getElementById('cover_url');
  const url = urlInput ? urlInput.value.trim() : '';
  if (url) {
    el.innerHTML = coverPreviewHtml(`${API_BASE}/api/metadata/cover?url=${encodeURIComponent(url)}`, '封面预览');
    return;
  }
  el.innerHTML = '';
}

// 自定义文件选择框：原生 input 透明覆盖整个区域，旁边显示已选文件名
function bindFileField(inputId, nameId) {
  const input = document.getElementById(inputId);
  const nameEl = document.getElementById(nameId);
  if (!input || !nameEl) return;
  const emptyText = nameEl.textContent || '未选择文件';
  const sync = () => {
    const file = input.files && input.files[0];
    nameEl.textContent = file ? file.name : emptyText;
    nameEl.title = file ? file.name : '';
  };
  input.addEventListener('change', sync);
  sync();
}

// ---------- 系列选择弹窗 ----------

// 繁简字符映射由 /js/zh-hans-map.js 提供；缺失时退回原文
const ZH_HANS_CHARS = (typeof window !== 'undefined' && window.ZH_HANS_CHARS) || {};

function toSimplifiedChinese(value) {
  return Array.from(String(value || ''))
    .map(ch => ZH_HANS_CHARS[ch] || ch)
    .join('');
}

function normalizeSeriesName(value) {
  return toSimplifiedChinese(value)
    .toLowerCase()
    .replace(/[\s·・\-—_.,，。:：!！?？'"“”‘’()（）【】\[\]]/g, '');
}

function levenshteinDistance(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      row[j] = Math.min(row[j - 1] + 1, previous[j] + 1, previous[j - 1] + cost);
    }
    previous = row;
  }
  return previous[b.length];
}

function seriesSimilarity(query, name) {
  const q = normalizeSeriesName(query);
  const n = normalizeSeriesName(name);
  if (!q || !n) return 0;
  if (q === n) return 1;
  if (n.includes(q)) return 0.95;
  if (q.includes(n)) return 0.9;
  const distance = levenshteinDistance(q, n);
  return 1 - distance / Math.max(q.length, n.length);
}

function fuzzySeriesMatches(query, series, limit, threshold) {
  const minScore = threshold == null ? 0.35 : threshold;
  return series
    .map(name => ({ name, score: seriesSimilarity(query, name) }))
    .filter(item => item.score >= minScore)
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, 'zh-Hans-CN'))
    .slice(0, limit || 20)
    .map(item => item.name);
}

// 上传页：有系列时书名不再是必填项
function syncUploadTitleRequirement() {
  const seriesInput = document.getElementById('series');
  const titleInput = document.getElementById('title');
  if (!seriesInput || !titleInput) return;
  if (seriesInput.value.trim()) titleInput.removeAttribute('required');
  else titleInput.setAttribute('required', '');
}

function closeSeriesModal() {
  const host = document.getElementById('series-modal-host');
  if (!host) return;
  const previousFocus = host.dataset.previousFocus ? document.getElementById(host.dataset.previousFocus) : null;
  host.innerHTML = '';
  host.dataset.previousFocus = '';
  document.body.classList.remove('modal-open');
  if (previousFocus && typeof previousFocus.focus === 'function') previousFocus.focus();
}

async function openSeriesPicker() {
  const seriesInput = document.getElementById('series');
  if (!seriesInput) return;

  let host = document.getElementById('series-modal-host');
  if (!host) {
    host = document.createElement('div');
    host.id = 'series-modal-host';
    document.body.appendChild(host);
  }
  host.dataset.previousFocus = document.activeElement && document.activeElement.id ? document.activeElement.id : 'series';
  const pickerToken = String(Date.now()) + Math.random().toString(36).slice(2);
  host.dataset.pickerToken = pickerToken;
  host.innerHTML = `
    <div class="app-modal-mask" data-series-mask>
      <div class="app-modal series-modal" role="dialog" aria-modal="true" aria-labelledby="series-modal-title">
        <header class="app-modal-head">
          <h2 id="series-modal-title">选择系列</h2>
          <button type="button" class="app-modal-close" data-series-close aria-label="关闭">×</button>
        </header>
        <div class="app-modal-body">
          <div id="series-list-pane">
            <div class="series-search">
              <input type="search" id="series-search" placeholder="搜索已有系列名" autocomplete="off" aria-label="搜索已有系列名" />
            </div>
            <div class="series-modal-list" id="series-modal-list"><div class="loading"></div></div>
            <div class="app-modal-actions">
              <button type="button" class="btn" data-series-close>取消</button>
            </div>
          </div>
          <div id="series-new-pane" hidden>
            <button type="button" class="series-back" id="series-back">← 返回系列列表</button>
            <p class="app-modal-desc">输入新的系列名。保存前会检查是否有相似系列。</p>
            <div class="form-group">
              <label for="series-new-name">系列名</label>
              <input type="text" id="series-new-name" maxlength="80" placeholder="输入新系列名" />
            </div>
            <div id="series-dup-warning"></div>
            <div class="app-modal-actions">
              <button type="button" class="btn" data-series-close>取消</button>
              <button type="button" class="btn btn-primary" id="series-new-confirm">使用该系列名</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
  document.body.classList.add('modal-open');

  host.querySelector('[data-series-mask]').addEventListener('click', e => {
    if (e.target.hasAttribute('data-series-mask')) closeSeriesModal();
  });
  host.querySelectorAll('[data-series-close]').forEach(btn => btn.addEventListener('click', closeSeriesModal));

  const search = document.getElementById('series-search');
  const listPane = document.getElementById('series-list-pane');
  const newPane = document.getElementById('series-new-pane');
  const newNameInput = document.getElementById('series-new-name');
  const warning = document.getElementById('series-dup-warning');
  const confirmNew = document.getElementById('series-new-confirm');

  let series = [];
  let listError = '';
  let forceNewName = '';
  const currentSeries = seriesInput.value.trim();

  function selectSeries(name) {
    seriesInput.value = name || '';
    seriesInput.title = name || '';
    syncUploadTitleRequirement();
    closeSeriesModal();
  }

  function renderListItems() {
    const list = document.getElementById('series-modal-list');
    if (!list) return;
    const query = search.value.trim();
    const matches = query ? fuzzySeriesMatches(query, series, 80, 0.3) : series.slice();
    const newLabel = query ? `新建系列「${escapeHtml(query)}」` : '新建系列';
    const existing = matches.map(name => {
      const active = name === currentSeries;
      return `
        <button type="button" class="series-option${active ? ' active' : ''}" data-series-name="${escapeAttr(name)}">
          <span class="series-option-main">${escapeHtml(name)}</span>
          ${active ? '<span class="series-option-tag">当前</span>' : ''}
        </button>
      `;
    }).join('');
    let empty = '';
    if (listError) empty = '<div class="series-empty">系列列表加载失败，可直接新建系列</div>';
    else if (series.length === 0) empty = '<div class="series-empty">还没有已有系列，点击「新建系列」开始</div>';
    else if (matches.length === 0) empty = '<div class="series-empty">没有匹配的系列，可点击「新建系列」</div>';
    list.innerHTML = `
      <button type="button" class="series-option series-option-new" data-series-action="new">
        <span class="series-option-main">${newLabel}</span>
        <span class="series-option-tag">输入新名称</span>
      </button>
      <button type="button" class="series-option${currentSeries ? '' : ' active'}" data-series-action="none">
        <span class="series-option-main">单行本</span>
        <span class="series-option-tag">不归入系列</span>
      </button>
      ${existing}
      ${empty}
    `;
    list.querySelectorAll('[data-series-action="new"]').forEach(btn => {
      btn.addEventListener('click', () => showNewPane(query));
    });
    list.querySelectorAll('[data-series-action="none"]').forEach(btn => {
      btn.addEventListener('click', () => selectSeries(''));
    });
    list.querySelectorAll('[data-series-name]').forEach(btn => {
      btn.addEventListener('click', () => selectSeries(btn.dataset.seriesName));
    });
  }

  function clearDuplicateWarning() {
    forceNewName = '';
    warning.innerHTML = '';
    if (confirmNew) {
      confirmNew.hidden = false;
      confirmNew.textContent = '使用该系列名';
    }
  }

  function showNewPane(prefill) {
    listPane.hidden = true;
    newPane.hidden = false;
    newNameInput.value = prefill || '';
    clearDuplicateWarning();
    newNameInput.focus();
    setTimeout(() => newNameInput.setSelectionRange(newNameInput.value.length, newNameInput.value.length), 0);
  }

  function showListPane() {
    newPane.hidden = true;
    listPane.hidden = false;
    search.focus();
  }

  function confirmNewSeries() {
    const name = newNameInput.value.trim();
    if (!name) {
      warning.innerHTML = '<div class="message error">请输入系列名</div>';
      newNameInput.focus();
      return;
    }
    if (forceNewName === name) {
      selectSeries(name);
      return;
    }
    const matches = fuzzySeriesMatches(name, series, 3, 0.4);
    if (matches.length === 0) {
      selectSeries(name);
      return;
    }
    forceNewName = name;
    warning.innerHTML = `
      <div class="series-dup-warning">
        <p class="series-dup-title">发现相似系列，是否使用已有系列？</p>
        <div class="series-dup-options">
          ${matches.map(item => `<button type="button" class="btn btn-sm" data-series-use="${escapeAttr(item)}">使用「${escapeHtml(item)}」</button>`).join('')}
        </div>
        <button type="button" class="btn btn-sm series-continue" id="series-continue-new">不是，继续使用「${escapeHtml(name)}」</button>
      </div>
    `;
    warning.querySelectorAll('[data-series-use]').forEach(btn => {
      btn.addEventListener('click', () => selectSeries(btn.dataset.seriesUse));
    });
    const continueBtn = document.getElementById('series-continue-new');
    if (continueBtn) continueBtn.addEventListener('click', () => selectSeries(name));
    if (confirmNew) confirmNew.hidden = true;
  }

  search.addEventListener('input', renderListItems);
  document.getElementById('series-back').addEventListener('click', showListPane);
  confirmNew.addEventListener('click', confirmNewSeries);
  newNameInput.addEventListener('input', clearDuplicateWarning);
  newNameInput.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      confirmNewSeries();
    }
  });

  try {
    const data = await api('/api/series');
    const list = Array.isArray(data) ? data : (Array.isArray(data.series) ? data.series : []);
    series = list.map(item => (typeof item === 'string' ? item : (item.name || ''))).filter(Boolean);
  } catch (e) {
    listError = e.message || '系列列表加载失败';
  }
  if (host.dataset.pickerToken !== pickerToken || !document.getElementById('series-modal-list')) return;
  renderListItems();
  search.focus();
}

async function downloadBook(bookId, filename) {
  try {
    const res = await fetch(`${API_BASE}/api/books/${bookId}/file`, {
      headers: { 'Authorization': `Bearer ${state.token}` }
    });
    if (!res.ok) throw new Error('下载失败');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  } catch (err) {
    alert('下载失败：' + err.message);
  }
}

// ---------- 修改书籍 ----------

async function renderBookEdit(container) {
  const bookId = currentId();
  revokeEditCoverObjectUrl();
  container.innerHTML = topBar() + '<div class="container"><div class="loading"></div></div>';
  try {
    const book = await api('/api/books/' + bookId, { method: 'GET' });
    if (!book.can_edit) {
      container.innerHTML = topBar() + '<div class="container"><div class="message error">你没有修改这本书的权限</div></div>';
      return;
    }
    container.innerHTML = topBar() + `
      <div class="container">
        <div class="detail-topbar">
          <button class="btn" onclick="navigate('/book/${bookId}')">← 返回详情</button>
        </div>
        <div class="panel panel-narrow">
          <div class="panel-title">修改书籍信息</div>
          <div id="edit-msg"></div>
          <form id="edit-form">
            <div class="form-group">
              <label>书名</label>
              <input type="text" id="edit-title" required value="${escapeAttr(book.title)}" />
            </div>
            <div class="form-group">
              <label>作者</label>
              <input type="text" id="edit-author" value="${escapeAttr(book.author || '')}" />
            </div>
            <div class="form-row">
              <div class="form-group">
                <label>系列名</label>
                <input type="text" id="edit-series" value="${escapeAttr(book.series || '')}" placeholder='留空表示单行本' />
              </div>
              <div class="form-group">
                <label>卷号</label>
                <input type="number" id="edit-volume" min="0" value="${escapeAttr(book.volume_number || 0)}" />
              </div>
            </div>
            <div class="form-row">
              <div class="form-group">
                <label>出版年</label>
                <input type="text" id="edit-year" value="${escapeAttr(book.publish_year || '')}" placeholder='例如：2012-8' />
              </div>
              <div class="form-group">
                <label>出版社</label>
                <input type="text" id="edit-publisher" value="${escapeAttr(book.publisher || '')}" />
              </div>
            </div>
            <div class="form-group">
              <label>ISBN</label>
              <input type="text" id="edit-isbn" value="${escapeAttr(book.isbn || '')}" />
            </div>
            <div class="form-group">
              <label>简介</label>
              <textarea id="edit-description" rows="6" placeholder='可自行填写或修改'>${escapeHtml(book.description || '')}</textarea>
            </div>
            <div class="form-group">
              <label>封面</label>
              <div id="edit-cover-preview"></div>
              <div class="form-row">
                <div class="form-group">
                  <label for="edit-cover">封面地址</label>
                  <input type="url" id="edit-cover" placeholder='https://...（留空保持当前封面）' autocapitalize="none" spellcheck="false" />
                </div>
                <div class="form-group">
                  <label for="edit-cover-file">上传新封面</label>
                  <div class="file-field">
                    <input type="file" id="edit-cover-file" accept="image/jpeg,image/png,image/webp,image/gif" />
                    <span class="file-select-btn">选择图片</span>
                    <span class="file-field-name" id="edit-cover-file-name">未选择文件</span>
                  </div>
                </div>
              </div>
              <div class="upload-hint">上传图片优先于地址；留空表示不修改封面。图片不超过 5MB。</div>
              <div class="meta-actions">
                ${book.format === 'epub' ? '<button type="button" class="btn" onclick="useEmbeddedCover()">使用内嵌封面</button>' : ''}
                ${book.cover ? '<button type="button" class="btn btn-danger" onclick="removeCover()">删除封面</button>' : ''}
              </div>
            </div>
            <div class="meta-actions">
              <button type="submit" class="btn btn-primary">保存修改</button>
              <button type="button" class="btn" onclick="navigate('/book/${bookId}')">取消</button>
            </div>
          </form>
        </div>
      </div>
    `;
    state.currentBook = book;
    refreshEditCoverPreview();
    const coverFileInput = document.getElementById('edit-cover-file');
    const coverUrlInput = document.getElementById('edit-cover');
    if (coverFileInput) coverFileInput.addEventListener('change', refreshEditCoverPreview);
    if (coverUrlInput) coverUrlInput.addEventListener('input', refreshEditCoverPreview);
    bindFileField('edit-cover-file', 'edit-cover-file-name');
    document.getElementById('edit-form').addEventListener('submit', saveBookEdit);
  } catch (err) {
    container.innerHTML = topBar() + `<div class="container"><div class="message error">加载失败：${escapeHtml(err.message)}</div></div>`;
    if (err.message.includes('未登录') || err.message.includes('过期')) {
      logout();
    }
  }
}

function revokeEditCoverObjectUrl() {
  if (editCoverObjectUrl) {
    URL.revokeObjectURL(editCoverObjectUrl);
    editCoverObjectUrl = '';
  }
}

function refreshEditCoverPreview() {
  const el = document.getElementById('edit-cover-preview');
  if (!el) return;
  revokeEditCoverObjectUrl();

  const fileInput = document.getElementById('edit-cover-file');
  const file = fileInput && fileInput.files && fileInput.files[0];
  if (file) {
    editCoverObjectUrl = URL.createObjectURL(file);
    el.innerHTML = coverPreviewHtml(editCoverObjectUrl, '新封面预览（优先使用）');
    return;
  }

  const urlInput = document.getElementById('edit-cover');
  const url = urlInput ? urlInput.value.trim() : '';
  if (url) {
    el.innerHTML = coverPreviewHtml(`${API_BASE}/api/metadata/cover?url=${encodeURIComponent(url)}`, '新封面预览');
    return;
  }

  const book = state.currentBook;
  if (book && book.cover) {
    el.innerHTML = coverPreviewHtml(`${API_BASE}/api/books/${book.id}/cover?v=${encodeURIComponent(book.cover)}`, '当前封面');
    return;
  }
  el.innerHTML = '<div class="upload-cover-preview"><span class="upload-cover-label">暂无封面，可上传图片、填写地址或读取 EPUB 内嵌封面</span></div>';
}

async function saveBookEdit(event) {
  if (event) event.preventDefault();
  const bookId = currentId();
  const payload = {
    title: document.getElementById('edit-title').value,
    author: document.getElementById('edit-author').value,
    series: document.getElementById('edit-series').value,
    volume_number: document.getElementById('edit-volume').value || '0',
    publish_year: document.getElementById('edit-year').value,
    publisher: document.getElementById('edit-publisher').value,
    isbn: document.getElementById('edit-isbn').value,
    description: document.getElementById('edit-description').value
  };
  const coverFileInput = document.getElementById('edit-cover-file');
  const coverFile = coverFileInput && coverFileInput.files ? coverFileInput.files[0] : null;
  if (coverFile && coverFile.size > 5 * 1024 * 1024) {
    showMsg('edit-msg', '封面图片不能超过 5MB', true);
    return;
  }
  const coverUrl = document.getElementById('edit-cover').value.trim();
  // 上传图片优先于地址；有图片时不再请求地址
  if (!coverFile && coverUrl) payload.cover_url = coverUrl;

  try {
    await api('/api/books/' + bookId, { method: 'PUT', body: payload });
  } catch (err) {
    showMsg('edit-msg', err.message, true);
    return;
  }

  if (coverFile) {
    try {
      const fd = new FormData();
      fd.append('cover', coverFile);
      await api('/api/books/' + bookId + '/cover', { method: 'POST', body: fd });
    } catch (err) {
      showMsg('edit-msg', '信息已保存，但封面上传失败：' + err.message, true);
      return;
    }
  }

  revokeEditCoverObjectUrl();
  showMsg('edit-msg', '已保存，正在返回详情…', false);
  setTimeout(() => navigate('/book/' + bookId), 700);
}

async function useEmbeddedCover() {
  const bookId = currentId();
  try {
    await api('/api/books/' + bookId + '/cover/embedded', { method: 'POST' });
    revokeEditCoverObjectUrl();
    showMsg('edit-msg', '已使用内嵌封面，正在刷新…', false);
    setTimeout(() => render(), 600);
  } catch (err) {
    showMsg('edit-msg', err.message, true);
  }
}

async function removeCover() {
  const bookId = currentId();
  try {
    await api('/api/books/' + bookId + '/cover', { method: 'DELETE' });
    revokeEditCoverObjectUrl();
    showMsg('edit-msg', '封面已删除', false);
    setTimeout(() => render(), 700);
  } catch (err) {
    showMsg('edit-msg', err.message, true);
  }
}

// ---------- 上传 ----------

function renderUpload(container) {
  revokeUploadCoverObjectUrl();
  container.innerHTML = topBar() + `
    <div class="container">
      <div class="panel panel-narrow">
        <div class="panel-title">上传新书</div>
        <div id="upload-msg"></div>
        <form id="upload-form">
          <div class="form-row form-row-series">
            <div class="form-group">
              <label for="series">系列</label>
              <input type="text" id="series" readonly placeholder="点击选择已有系列，或新建系列" aria-haspopup="dialog" />
              <div class="upload-hint">不选择表示单行本；选择系列后书名和简介都不是必填</div>
            </div>
            <div class="form-group">
              <label for="volume_number">卷号</label>
              <input type="number" id="volume_number" min="0" placeholder="1" />
              <div class="upload-hint">0 表示无卷号</div>
            </div>
          </div>
          <div class="form-group">
            <label>书名</label>
            <div class="meta-search">
              <input type="text" id="title" required placeholder='例如：活着' />
              <button type="button" class="btn btn-primary" onclick="searchMetadataForUpload()">搜索元数据</button>
            </div>
            <div class="upload-hint">有系列时可不填；输入书名后点「搜索元数据」，可自动补全作者、出版年、出版社、系列、简介与封面</div>
          </div>

          <div id="upload-meta-results" class="meta-results"></div>

          <div class="form-group">
            <label>作者</label>
            <input type="text" id="author" placeholder='作者名' />
          </div>
          <div class="form-row">
            <div class="form-group">
              <label>出版年</label>
              <input type="text" id="publish_year" placeholder='例如：2012-8' />
            </div>
            <div class="form-group">
              <label>出版社</label>
              <input type="text" id="publisher" placeholder='出版社' />
            </div>
          </div>
          <div class="form-group">
            <label>ISBN</label>
            <input type="text" id="isbn" placeholder='ISBN' />
          </div>
          <div class="form-group">
            <label>简介</label>
            <textarea id="description" rows="5" placeholder='可自动填入，也可自行填写或修改'></textarea>
            <div class="upload-hint">选填；有系列时也可留空</div>
          </div>
          <div class="form-group">
            <label for="file">书籍文件</label>
            <div class="file-field">
              <input type="file" id="file" accept=".epub,.pdf,.txt,.docx,.mobi,.azw3" required />
              <span class="file-select-btn">选择文件</span>
              <span class="file-field-name" id="file-name">未选择文件</span>
            </div>
            <div class="upload-hint">支持 EPUB、PDF、TXT、DOCX、MOBI、AZW3</div>
          </div>
          <div class="form-group">
            <label>封面</label>
            <div class="form-row">
              <div class="form-group">
                <label for="cover_url">封面地址</label>
                <input type="url" id="cover_url" placeholder="https://...（可选）" autocapitalize="none" spellcheck="false" />
              </div>
              <div class="form-group">
                <label for="cover_file">上传封面图片</label>
                <div class="file-field">
                  <input type="file" id="cover_file" accept="image/jpeg,image/png,image/webp,image/gif" />
                  <span class="file-select-btn">选择图片</span>
                  <span class="file-field-name" id="cover-file-name">未选择文件</span>
                </div>
              </div>
            </div>
            <div class="upload-hint">上传图片优先于地址；都不填时，EPUB 会自动读取内嵌封面。图片不超过 5MB。</div>
            <div id="upload-cover-preview"></div>
          </div>
          <button type="submit" class="btn btn-primary btn-block" id="upload-submit">上传</button>
        </form>
      </div>
    </div>
  `;

  const coverFileInput = document.getElementById('cover_file');
  const coverUrlInput = document.getElementById('cover_url');
  if (coverFileInput) coverFileInput.addEventListener('change', refreshUploadCoverPreview);
  if (coverUrlInput) coverUrlInput.addEventListener('input', refreshUploadCoverPreview);
  bindFileField('file', 'file-name');
  bindFileField('cover_file', 'cover-file-name');
  const seriesInput = document.getElementById('series');
  if (seriesInput) {
    seriesInput.addEventListener('click', openSeriesPicker);
    seriesInput.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openSeriesPicker();
      }
    });
  }
  syncUploadTitleRequirement();

  document.getElementById('upload-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const bookFile = document.getElementById('file').files[0];
    if (!bookFile) {
      showMsg('upload-msg', '请选择书籍文件', true);
      return;
    }
    const coverFile = coverFileInput && coverFileInput.files ? coverFileInput.files[0] : null;
    if (coverFile && coverFile.size > 5 * 1024 * 1024) {
      showMsg('upload-msg', '封面图片不能超过 5MB', true);
      return;
    }

    const submitBtn = document.getElementById('upload-submit');
    const formData = new FormData();
    formData.append('title', document.getElementById('title').value);
    formData.append('author', document.getElementById('author').value);
    formData.append('publish_year', document.getElementById('publish_year').value);
    formData.append('publisher', document.getElementById('publisher').value);
    formData.append('isbn', document.getElementById('isbn').value);
    formData.append('description', document.getElementById('description').value);
    formData.append('series', document.getElementById('series').value);
    formData.append('volume_number', document.getElementById('volume_number').value || '0');
    const coverUrl = coverUrlInput ? coverUrlInput.value.trim() : '';
    if (coverUrl) formData.append('cover_url', coverUrl);
    // 封面文件先于书籍文件提交，封面校验失败时不会留下书籍临时文件
    if (coverFile) formData.append('cover_file', coverFile);
    formData.append('file', bookFile);

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = '上传中…';
    }
    try {
      const created = await api('/api/books', { method: 'POST', body: formData });
      revokeUploadCoverObjectUrl();
      let text = '上传成功';
      if (created.cover_warning) text += '；' + created.cover_warning;
      else if (created.cover_source === 'embedded') text += '，已自动读取内嵌封面';
      showMsg('upload-msg', text, false);
      setTimeout(() => navigate('/book/' + created.id), created.cover_warning ? 1800 : 900);
    } catch (err) {
      showMsg('upload-msg', err.message, true);
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = '上传';
      }
    }
  });
}

function dialogHost() {
  let host = document.getElementById('dialog-host');
  if (!host) {
    host = document.createElement('div');
    host.id = 'dialog-host';
    document.body.appendChild(host);
  }
  return host;
}

function openDialog(opts) {
  const host = dialogHost();
  host.innerHTML = `
    <div class="dialog-mask" data-dialog-mask>
      <div class="dialog" role="dialog" aria-modal="true" aria-label="${escapeAttr(opts.title)}">
        <header class="dialog-head">
          <h2>${escapeHtml(opts.title)}</h2>
          <button class="dialog-close" data-dialog-close aria-label="关闭">×</button>
        </header>
        <div class="dialog-body">${opts.body || ''}</div>
        <footer class="dialog-foot">${opts.actions || '<button class="btn" data-dialog-close>关闭</button>'}</footer>
      </div>
    </div>
  `;
  host.querySelector('[data-dialog-mask]').addEventListener('click', e => {
    if (e.target.hasAttribute('data-dialog-mask')) closeDialog();
  });
  host.querySelectorAll('[data-dialog-close]').forEach(btn => btn.addEventListener('click', closeDialog));
  document.body.classList.add('modal-open');
  if (opts.onMount) opts.onMount(host);
  const first = host.querySelector('input, select');
  if (first) first.focus();
}

function closeDialog() {
  const host = document.getElementById('dialog-host');
  if (host) host.innerHTML = '';
  document.body.classList.remove('modal-open');
}

async function ensureSeriesList() {
  try {
    state.seriesList = await api('/api/series');
  } catch (e) {
    state.seriesList = state.seriesList || [];
  }
  return state.seriesList;
}

function seriesOptionHtml(currentId) {
  const list = state.seriesList || [];
  const options = list.map(s => `
    <option value="${escapeAttr(s.id)}"${s.id === currentId ? ' selected' : ''}>${escapeHtml(s.title)}（${s.book_count} 本）</option>
  `).join('');
  return `
    <option value=""${currentId ? '' : ' selected'}>单行本（不加入系列）</option>
    ${options}
    <option value="__new">＋ 新建系列…</option>
  `;
}

function removeFromSeries(bookId) {
  openDialog({
    title: '移出系列',
    body: '<p class="dialog-text">移出后这本书会变成单行本，书籍文件和阅读记录都会保留。</p>',
    actions: `<button class="btn" data-dialog-close>取消</button>
      <button class="btn btn-primary" id="dialog-confirm">移出系列</button>`,
    onMount(host) {
      host.querySelector('#dialog-confirm').addEventListener('click', async e => {
        const btn = e.currentTarget;
        btn.disabled = true;
        try {
          await api('/api/books/' + bookId, { method: 'PUT', body: { series_id: null } });
          closeDialog();
          render();
        } catch (err) {
          closeDialog();
          openDialog({
            title: '移出失败',
            body: `<p class="dialog-text">${escapeHtml(err.message)}</p>`
          });
        }
      });
    }
  });
}

async function openSeriesMove(bookId) {
  await ensureSeriesList();
  const book = (state.books || []).find(b => b.id === bookId);
  const currentId = book ? book.series_id : '';
  openDialog({
    title: '调整系列',
    body: `
      <p class="dialog-text">选一本书要归入的系列，也可以在这里新建一个。</p>
      <div class="form-group">
        <label for="series-pick">系列</label>
        <select id="series-pick">${seriesOptionHtml(currentId)}</select>
      </div>
      <div class="form-group" id="series-new-wrap" hidden>
        <label for="series-new">新系列名</label>
        <input type="text" id="series-new" maxlength="60" placeholder="留空会建一个空白系列" />
        <div class="upload-hint">空白系列显示为未命名系列，之后可以改名字</div>
      </div>
      <div id="series-dialog-msg"></div>
    `,
    actions: `<button class="btn" data-dialog-close>取消</button>
      <button class="btn btn-primary" id="series-save">保存</button>`,
    onMount(host) {
      const pick = host.querySelector('#series-pick');
      const wrap = host.querySelector('#series-new-wrap');
      pick.addEventListener('change', () => {
        wrap.hidden = pick.value !== '__new';
        if (!wrap.hidden) host.querySelector('#series-new').focus();
      });
      host.querySelector('#series-save').addEventListener('click', async e => {
        const btn = e.currentTarget;
        btn.disabled = true;
        try {
          let seriesId = pick.value;
          if (seriesId === '__new') {
            const name = host.querySelector('#series-new').value.trim();
            if (name.length > 60) throw new Error('系列名不能超过 60 个字符');
            const created = await api('/api/series', { method: 'POST', body: { name } });
            seriesId = created.id;
          }
          await api('/api/books/' + bookId, {
            method: 'PUT',
            body: { series_id: seriesId || null }
          });
          closeDialog();
          render();
        } catch (err) {
          showMsg('series-dialog-msg', err.message, true);
          btn.disabled = false;
        }
      });
    }
  });
}

async function openSeriesRename(seriesId) {
  await ensureSeriesList();
  const series = (state.seriesList || []).find(s => s.id === seriesId);
  if (!series) return;
  openDialog({
    title: '重命名系列',
    body: `
      <p class="dialog-text">改完后，这个系列下的 ${series.book_count} 本书会一起显示新名字。</p>
      <div class="form-group">
        <label for="series-rename">系列名</label>
        <input type="text" id="series-rename" maxlength="60" value="${escapeAttr(series.name || '')}" placeholder="留空则显示为未命名系列" />
      </div>
      <div id="series-dialog-msg"></div>
    `,
    actions: `<button class="btn" data-dialog-close>取消</button>
      <button class="btn btn-primary" id="series-save">保存</button>`,
    onMount(host) {
      const input = host.querySelector('#series-rename');
      const save = async e => {
        const btn = e.currentTarget;
        btn.disabled = true;
        try {
          await api('/api/series/' + seriesId, { method: 'PUT', body: { name: input.value } });
          closeDialog();
          await ensureSeriesList();
          render();
        } catch (err) {
          showMsg('series-dialog-msg', err.message, true);
          btn.disabled = false;
        }
      };
      host.querySelector('#series-save').addEventListener('click', save);
      input.addEventListener('keydown', ev => {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          host.querySelector('#series-save').click();
        }
      });
    }
  });
}

// ---------- 批量导入 ----------

// 导入支持的文件格式，和后端保持一致
const IMPORT_EXTENSIONS = ['epub', 'pdf', 'txt', 'docx', 'mobi', 'azw3'];
const IMPORT_CHUNK = 5;

// 书名直接取原文件名：去掉扩展名，保留文件名里的其它文字
function titleFromFile(name) {
  const base = String(name || '').split(/[\\/]/).pop();
  const dot = base.lastIndexOf('.');
  const stem = dot > 0 ? base.slice(0, dot) : base;
  return stem.trim() || '未命名文档';
}

function importExtOf(name) {
  const base = String(name || '').split(/[\\/]/).pop();
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
}

// 同名判断忽略大小写和多余空白，和后端 titleKey 保持一致
function normalizeTitle(title) {
  return String(title || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

async function renderImport(container) {
  state.importFiles = [];
  state.importBusy = false;
  container.innerHTML = topBar() + '<div class="container" id="import-container"><div class="loading"></div></div>';
  try {
    const [books, series] = await Promise.all([
      api('/api/books', { method: 'GET' }),
      api('/api/series', { method: 'GET' })
    ]);
    state.books = books;
    state.seriesList = series;
    paintImportPage();
  } catch (err) {
    container.innerHTML = topBar() + `<div class="container"><div class="message error">加载失败：${escapeHtml(err.message)}</div></div>`;
    if (err.message.includes('未登录') || err.message.includes('过期')) logout();
  }
}

function paintImportPage() {
  const container = document.getElementById('import-container');
  if (!container) return;
  // 空白系列没有名字，在导入页里分不清，只列已命名的系列
  const namedSeries = (state.seriesList || []).filter(s => String(s.name || '').trim());
  const seriesOptions = namedSeries.map(s => `
    <option value="${escapeAttr(s.id)}">${escapeHtml(s.title)}（${s.book_count} 本）</option>
  `).join('');

  container.innerHTML = `
    <div class="detail-topbar">
      <button class="btn" onclick="navigate('/')">← 返回书架</button>
    </div>

    <div class="panel import-panel">
      <div class="panel-title">批量导入</div>
      <div id="import-msg"></div>

      <div class="import-drop" id="import-drop">
        <input type="file" id="import-input" accept=".epub,.pdf,.txt,.docx,.mobi,.azw3" multiple hidden />
        <button type="button" class="btn btn-primary" id="import-pick">选择文件</button>
        <p class="import-drop-hint">一次选中多本，也可以把文件拖到这里</p>
        <p class="upload-hint">支持 EPUB、PDF、TXT、DOCX、MOBI、AZW3，单本不超过 100 MB；书名直接取原文件名</p>
      </div>

      <div id="import-files"></div>

      <fieldset class="account-fieldset import-series">
        <legend>导入到哪个系列</legend>
        <label class="radio-row">
          <input type="radio" name="import-series-mode" value="new" checked />
          <span>新建系列<em>默认新建一个空白系列，导入后可以改名</em></span>
        </label>
        <div class="import-sub" id="import-new-name">
          <input type="text" id="import-series-name" maxlength="60" placeholder="系列名，留空就是一个空白系列" />
        </div>
        <label class="radio-row">
          <input type="radio" name="import-series-mode" value="existing"${seriesOptions ? '' : ' disabled'} />
          <span>加入已有系列<em>${seriesOptions ? '把这次导入的书放进现有系列' : '还没有已命名的系列'}</em></span>
        </label>
        <div class="import-sub" id="import-existing" hidden>
          <select id="import-series-id">
            ${seriesOptions || '<option value="">还没有已命名的系列</option>'}
          </select>
        </div>
        <label class="radio-row">
          <input type="radio" name="import-series-mode" value="none" />
          <span>不加入系列<em>每本书都是单行本</em></span>
        </label>
      </fieldset>

      <div class="import-actions">
        <button type="button" class="btn btn-primary" id="import-start" disabled>开始导入</button>
        <span class="import-count" id="import-count">还没有选择文件</span>
      </div>

      <div class="import-progress" id="import-progress" hidden>
        <div class="import-progress-bar" id="import-progress-bar"></div>
      </div>

      <div id="import-result"></div>
    </div>
  `;
  bindImportPage();
  paintImportFiles();
}

function bindImportPage() {
  const input = document.getElementById('import-input');
  const pick = document.getElementById('import-pick');
  const drop = document.getElementById('import-drop');

  if (pick && input) pick.addEventListener('click', () => input.click());

  if (input) {
    input.addEventListener('change', () => {
      // 每次重新选择都替换整批，避免和上一次的文件混在一起
      state.importFiles = Array.from(input.files || []);
      paintImportFiles();
    });
  }

  // 拖拽导入：直接收下文件对象，不再经过 input
  if (drop) {
    ['dragenter', 'dragover'].forEach(type => {
      drop.addEventListener(type, e => {
        e.preventDefault();
        drop.classList.add('dragging');
      });
    });
    ['dragleave', 'drop'].forEach(type => {
      drop.addEventListener(type, e => {
        e.preventDefault();
        drop.classList.remove('dragging');
      });
    });
    drop.addEventListener('drop', e => {
      const dropped = Array.from((e.dataTransfer && e.dataTransfer.files) || []);
      if (!dropped.length) return;
      state.importFiles = dropped;
      paintImportFiles();
    });
  }

  const fileList = document.getElementById('import-files');
  if (fileList) {
    fileList.addEventListener('click', e => {
      const btn = e.target.closest('[data-remove-file]');
      if (!btn || state.importBusy) return;
      const index = parseInt(btn.dataset.removeFile, 10);
      state.importFiles = state.importFiles.filter((_, i) => i !== index);
      paintImportFiles();
    });
  }

  document.querySelectorAll('input[name="import-series-mode"]').forEach(radio => {
    radio.addEventListener('change', () => {
      const mode = document.querySelector('input[name="import-series-mode"]:checked').value;
      const newName = document.getElementById('import-new-name');
      const existing = document.getElementById('import-existing');
      if (newName) newName.hidden = mode !== 'new';
      if (existing) existing.hidden = mode !== 'existing';
    });
  });

  const start = document.getElementById('import-start');
  if (start) start.addEventListener('click', startImport);
}

// 逐本判断：能不能导入、是否和书架里的书同名、批内是否重名
function analyzeImportFiles() {
  const existing = new Set((state.books || []).map(b => normalizeTitle(b.title)));
  const seen = new Set();
  return state.importFiles.map((file, index) => {
    const title = titleFromFile(file.name);
    const key = normalizeTitle(title);
    const supported = IMPORT_EXTENSIONS.includes(importExtOf(file.name));
    const dupExisting = supported && existing.has(key);
    const dupInBatch = supported && seen.has(key);
    if (supported) seen.add(key);
    return { file, index, title, supported, dupExisting, dupInBatch };
  });
}

function paintImportFiles() {
  const box = document.getElementById('import-files');
  const count = document.getElementById('import-count');
  const start = document.getElementById('import-start');
  if (!box) return;

  const rows = analyzeImportFiles();
  if (!rows.length) {
    box.innerHTML = '';
    if (count) count.textContent = '还没有选择文件';
    if (start) start.disabled = true;
    return;
  }

  const supported = rows.filter(r => r.supported);
  const duplicate = supported.filter(r => r.dupExisting || r.dupInBatch);
  const unsupported = rows.length - supported.length;
  const summary = [`已选 ${rows.length} 个文件`];
  if (supported.length) summary.push(`可导入 ${supported.length} 本`);
  if (duplicate.length) summary.push(`${duplicate.length} 本同名`);
  if (unsupported) summary.push(`${unsupported} 个格式不支持`);
  if (count) count.textContent = summary.join('，');
  if (start) start.disabled = supported.length === 0 || state.importBusy;

  box.innerHTML = `
    <ul class="import-file-list">
      ${rows.map(row => `
        <li class="import-file${row.supported ? '' : ' unsupported'}">
          <span class="import-file-format">${escapeHtml(importExtOf(row.file.name).toUpperCase() || '—')}</span>
          <span class="import-file-body">
            <span class="import-file-title">${escapeHtml(row.title)}</span>
            <span class="import-file-name">${escapeHtml(row.file.name)}</span>
          </span>
          <span class="import-file-flags">
            ${row.dupExisting || row.dupInBatch ? '<span class="import-flag">同名</span>' : ''}
            ${row.supported ? '' : '<span class="import-flag import-flag-warn">不支持</span>'}
          </span>
          <button type="button" class="import-file-remove" data-remove-file="${row.index}" aria-label="移除这个文件">×</button>
        </li>
      `).join('')}
    </ul>
    ${duplicate.length ? `<p class="import-note">同名书籍会在导入时提醒你确认，可以跳过，也可以仍然导入。</p>` : ''}
  `;
}

// 点「开始导入」：先算出同名项，有同名就先弹窗确认
function startImport() {
  if (state.importBusy) return;
  const rows = analyzeImportFiles().filter(r => r.supported);
  if (!rows.length) {
    showMsg('import-msg', '请先选择要导入的文件', true);
    return;
  }
  const duplicates = rows.filter(r => r.dupExisting || r.dupInBatch);
  if (duplicates.length) {
    openDuplicateDialog(duplicates);
    return;
  }
  runImport('skip');
}

function openDuplicateDialog(duplicates) {
  const shown = duplicates.slice(0, 8).map(r => `<li>${escapeHtml(r.title)}</li>`).join('');
  const rest = duplicates.length > 8 ? `<p class="dialog-text">还有 ${duplicates.length - 8} 本同名，未在这里列出。</p>` : '';
  openDialog({
    title: '发现同名书籍',
    body: `
      <p class="dialog-text">有 ${duplicates.length} 本书同名，有的和书架里已有的书重名，有的在这批文件里重复：</p>
      <ul class="dialog-list">${shown}</ul>
      ${rest}
      <p class="dialog-text">可以跳过这些同名书籍，也可以仍然全部导入。</p>
    `,
    actions: `
      <button class="btn" data-dialog-close>取消</button>
      <button class="btn" id="dup-skip">跳过重名</button>
      <button class="btn btn-primary" id="dup-import">仍然导入</button>
    `,
    onMount(host) {
      host.querySelector('#dup-skip').addEventListener('click', () => {
        closeDialog();
        runImport('skip');
      });
      host.querySelector('#dup-import').addEventListener('click', () => {
        closeDialog();
        runImport('import');
      });
    }
  });
}

function importSeriesChoice() {
  const checked = document.querySelector('input[name="import-series-mode"]:checked');
  const mode = checked ? checked.value : 'new';
  if (mode === 'existing') {
    const pick = document.getElementById('import-series-id');
    return { mode, seriesId: pick ? pick.value : '' };
  }
  const nameInput = document.getElementById('import-series-name');
  return { mode, seriesName: nameInput ? nameInput.value.trim() : '' };
}

// 分批上传，每批 5 本，进度条按已处理数量推进
async function runImport(duplicateMode) {
  const rows = analyzeImportFiles().filter(r => r.supported);
  if (!rows.length) return;

  const choice = importSeriesChoice();
  if (choice.mode === 'existing' && !choice.seriesId) {
    showMsg('import-msg', '请选择要加入的系列', true);
    return;
  }
  if (choice.seriesName && choice.seriesName.length > 60) {
    showMsg('import-msg', '系列名不能超过 60 个字符', true);
    return;
  }

  state.importBusy = true;
  const startBtn = document.getElementById('import-start');
  const progress = document.getElementById('import-progress');
  const bar = document.getElementById('import-progress-bar');
  if (startBtn) startBtn.disabled = true;
  if (progress) progress.hidden = false;
  if (bar) bar.style.width = '0%';

  let imported = [];
  let skipped = [];
  let series = null;
  let failed = 0;
  let lastError = '';
  // 分批上传时，后续批次沿用第一批建好的系列，避免建出多个空白系列
  let targetSeriesId = choice.mode === 'existing' ? choice.seriesId : '';

  try {
    for (let i = 0; i < rows.length; i += IMPORT_CHUNK) {
      const chunk = rows.slice(i, i + IMPORT_CHUNK);
      const formData = new FormData();
      chunk.forEach(row => formData.append('files', row.file, row.file.name));
      formData.append('series_mode', targetSeriesId ? 'existing' : choice.mode);
      if (targetSeriesId) formData.append('series_id', targetSeriesId);
      if (!targetSeriesId && choice.mode === 'new') formData.append('series_name', choice.seriesName);
      formData.append('duplicate_mode', duplicateMode);

      try {
        const data = await api('/api/books/import', { method: 'POST', body: formData });
        imported = imported.concat(data.imported || []);
        skipped = skipped.concat(data.skipped || []);
        if (data.series) {
          series = data.series;
          if (!targetSeriesId) targetSeriesId = data.series.id;
        }
      } catch (err) {
        failed += chunk.length;
        lastError = err.message;
      }

      const done = Math.min(i + chunk.length, rows.length);
      if (bar) bar.style.width = Math.round((done / rows.length) * 100) + '%';
      showMsg('import-msg', `正在导入 ${done} / ${rows.length} 本…`, false);
    }

    state.importFiles = [];
    paintImportFiles();
    paintImportResult({ imported, skipped, series, failed, lastError, duplicateMode });
    showMsg('import-msg', `导入完成：成功 ${imported.length} 本`, false);

    // 结果出来后刷新书架与系列，后续再导入时同名判断才准确
    try {
      const [books, seriesList] = await Promise.all([api('/api/books'), api('/api/series')]);
      state.books = books;
      state.seriesList = seriesList;
    } catch (e) {}
  } catch (err) {
    showMsg('import-msg', '导入失败：' + err.message, true);
  } finally {
    state.importBusy = false;
    if (startBtn) startBtn.disabled = state.importFiles.length === 0;
    if (progress) progress.hidden = true;
    if (bar) bar.style.width = '0%';
  }
}

function paintImportResult(result) {
  const box = document.getElementById('import-result');
  if (!box) return;
  const imported = result.imported || [];
  const skipped = result.skipped || [];
  const dupCount = skipped.filter(s => s.reason === '同名').length;
  const unsupported = skipped.filter(s => s.reason === '格式不支持').length;

  const summary = [`成功导入 ${imported.length} 本`];
  if (dupCount) summary.push(`跳过同名 ${dupCount} 本`);
  if (unsupported) summary.push(`格式不支持 ${unsupported} 个`);
  if (result.failed) summary.push(`${result.failed} 本上传失败`);
  if (result.failed && result.lastError) summary.push(`原因：${result.lastError}`);

  const first = imported[0];
  box.innerHTML = `
    <div class="import-result">
      <div class="import-result-title">${escapeHtml(summary.join('，'))}</div>
      ${result.series ? `<p class="import-result-line">已放进系列「${escapeHtml(result.series.title)}」，共 ${result.series.book_count} 本；可以在书籍详情里改名，或把书移出系列。</p>` : ''}
      ${dupCount ? '<p class="import-result-line">同名书籍已跳过；想保留的话，可以重新选择这些文件并选择「仍然导入」。</p>' : ''}
      ${imported.length ? `
        <ul class="import-result-list">
          ${imported.slice(0, 20).map(b => `<li>${escapeHtml(b.title)}</li>`).join('')}
        </ul>
      ` : ''}
      <div class="import-result-actions">
        ${first ? `<button class="btn btn-primary" onclick="navigate('/book/${first.id}')">查看导入的书籍</button>` : ''}
        <button class="btn" onclick="navigate('/')">回到书架</button>
      </div>
    </div>
  `;
}

// ---------- 账户中心 ----------

// 相对时间：历史记录角标用
function relativeTime(iso) {
  if (!iso) return '';
  const t = new Date(iso).getTime();
  if (isNaN(t)) return '';
  const diff = Date.now() - t;
  if (diff < 0) return '刚刚';
  const min = Math.floor(diff / 60000);
  if (min < 1) return '刚刚';
  if (min < 60) return min + ' 分钟前';
  const hour = Math.floor(min / 60);
  if (hour < 24) return hour + ' 小时前';
  const day = Math.floor(hour / 24);
  if (day < 30) return day + ' 天前';
  const d = new Date(t);
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// 网格里的一张书卡：封面 + 书名 + 作者 + 可选角标
function cloudBookCard(book, opts) {
  const o = opts || {};
  const badge = o.badge ? `<span class="collection-badge">${escapeHtml(o.badge)}</span>` : '';
  return `
    <li class="cloud-book-card" data-book-id="${escapeAttr(book.id)}" data-href="${escapeAttr(o.href || '#/book/' + book.id)}">
      <div class="cloud-book-cover">
        ${coverBlock(book)}
        ${badge}
      </div>
      <div class="cloud-book-title">${escapeHtml(book.title)}</div>
      <div class="cloud-book-author">${escapeHtml(book.author || '未知作者')}</div>
    </li>
  `;
}

// 一级只展示 5 本，超出时给「查看全部」
const FEATURED_LIMIT = 5;

function collectionSection(opts) {
  const items = opts.items || [];
  const total = opts.total || 0;
  const shown = items.slice(0, FEATURED_LIMIT);
  const hasMore = total > FEATURED_LIMIT;
  const empty = total === 0;

  return `
    <section class="cloud-card collection-panel">
      <span class="cloud-deco" aria-hidden="true"></span>
      <header class="collection-head">
        <h2 class="collection-title">${CLOUD_ICON}<span>${escapeHtml(opts.title)}</span></h2>
        <div class="collection-head-right">
          <span class="collection-count">共 ${total} 本</span>
          ${hasMore ? `<button class="btn btn-sm collection-more" data-open-collection="${escapeAttr(opts.kind)}">查看全部</button>` : ''}
        </div>
      </header>
      ${empty
        ? `<div class="collection-empty">${escapeHtml(opts.emptyText || '还没有内容。')}</div>`
        : `<ul class="collection-grid">${shown.map(item => cloudBookCard(item.book, {
            href: opts.hrefFor(item.book),
            badge: opts.badgeFor ? opts.badgeFor(item) : ''
          })).join('')}</ul>`}
    </section>
  `;
}

async function renderAccount(container) {
  container.innerHTML = topBar() + '<div class="container" id="account-container"><div class="loading"></div></div>';
  try {
    const [me, history, mine] = await Promise.all([
      api('/api/auth/me', { method: 'GET' }),
      api('/api/history?limit=200', { method: 'GET' }),
      api('/api/my-books?limit=200', { method: 'GET' })
    ]);
    state.user = me.user;
    state.history = history.items || [];
    state.historyTotal = history.total || 0;
    state.myBooks = mine.items || [];
    state.myBooksTotal = mine.total || 0;
    paintAccount(container);
  } catch (err) {
    container.innerHTML = topBar() + `<div class="container"><div class="message error">加载失败：${escapeHtml(err.message)}</div></div>`;
    if (err.message.includes('未登录') || err.message.includes('过期')) logout();
  }
}

function paintAccount(container) {
  const user = state.user || {};
  const roleLabel = user.role === 'admin' ? '管理员' : '普通用户';

  const historySection = collectionSection({
    title: '历史阅读',
    kind: 'history',
    total: state.historyTotal,
    items: state.history,
    emptyText: '还没有阅读记录，打开一本书就会出现在这里。',
    // 历史卡片直接续读
    hrefFor: book => '#/reader/' + book.id,
    badgeFor: item => relativeTime(item.last_read_at)
  });

  const mineSection = collectionSection({
    title: '我的上传',
    kind: 'my-books',
    total: state.myBooksTotal,
    items: state.myBooks,
    emptyText: '你还没有上传过书籍。',
    hrefFor: book => '#/book/' + book.id,
    badgeFor: () => '我上传'
  });

  container.innerHTML = topBar() + `
    <div class="container account-page">
      <div class="account-topbar">
        <a class="btn" href="/">← 返回书架</a>
      </div>

      <section class="cloud-card account-card">
        <span class="cloud-deco" aria-hidden="true"></span>
        <header class="account-head">
          <span class="account-avatar" aria-hidden="true">${CLOUD_ICON}</span>
          <div class="account-head-text">
            <h1 class="account-title">${escapeHtml(displayName(user))}</h1>
            <p class="account-sub">
              <span class="user-role">${roleLabel}</span>
              ${escapeHtml(user.email || '')}
            </p>
          </div>
        </header>

        <div id="account-msg"></div>

        <form id="account-form" class="account-form" novalidate>
          <fieldset class="account-fieldset">
            <legend>资料</legend>
            <div class="form-group">
              <label for="account-name">显示名称</label>
              <input type="text" id="account-name" maxlength="32" value="${escapeAttr(displayName(user))}" placeholder="显示名称" />
              <div class="upload-hint">用于顶栏和账户中心展示，1 到 32 个字符</div>
            </div>
            <div class="form-group">
              <label for="account-email">邮箱</label>
              <input type="email" id="account-email" value="${escapeAttr(user.email || '')}" placeholder="邮箱地址" autocapitalize="none" spellcheck="false" />
              <div class="upload-hint">用于登录，修改后请用新邮箱登录；保存时会验证当前密码</div>
            </div>
          </fieldset>

          <fieldset class="account-fieldset">
            <legend>修改密码</legend>
            <div class="upload-hint" style="margin:0 0 12px">修改密码时会弹窗验证当前密码。</div>
            <div class="form-row">
              <div class="form-group">
                <label for="account-new">新密码</label>
                <input type="password" id="account-new" autocomplete="new-password" placeholder="不修改请留空" />
              </div>
              <div class="form-group">
                <label for="account-confirm">确认新密码</label>
                <input type="password" id="account-confirm" autocomplete="new-password" placeholder="再输入一次新密码" />
              </div>
            </div>
            <div class="account-match" id="account-match" hidden>两次输入的密码不一致</div>
          </fieldset>

          <div class="account-actions">
            <button type="submit" class="btn btn-primary" id="account-save">保存修改</button>
            <button type="button" class="btn btn-danger" onclick="logout()">退出登录</button>
          </div>
        </form>
      </section>

      ${historySection}
      ${mineSection}
    </div>
  `;

  bindAccountForm();
  bindCollectionCards();
}

function bindAccountForm() {
  const form = document.getElementById('account-form');
  if (!form) return;
  const pwd = document.getElementById('account-new');
  const confirm = document.getElementById('account-confirm');
  const matchTip = document.getElementById('account-match');
  const saveBtn = document.getElementById('account-save');

  // 两个密码框实时比对，不一致就禁用保存
  const syncMatch = () => {
    const a = pwd.value;
    const b = confirm.value;
    const mismatch = !!a && !!b && a !== b;
    matchTip.hidden = !mismatch;
    saveBtn.disabled = mismatch;
  };
  pwd.addEventListener('input', syncMatch);
  confirm.addEventListener('input', syncMatch);

  async function applyAccountChanges(payload) {
    const data = await api('/api/account', { method: 'PUT', body: payload });
    state.user = data.user;
    if (data.token) {
      state.token = data.token;
      localStorage.setItem('token', data.token);
    }
    paintAccount(document.getElementById('app'));
    showMsg('account-msg', '已保存', false);
  }

  form.addEventListener('submit', async e => {
    e.preventDefault();
    const name = document.getElementById('account-name').value.trim();
    const email = document.getElementById('account-email').value.trim();
    const next = pwd.value;
    const nextConfirm = confirm.value;

    if (!name) return showMsg('account-msg', '显示名称不能为空', true);
    if (!email) return showMsg('account-msg', '邮箱不能为空', true);
    if (!EMAIL_PATTERN.test(email)) return showMsg('account-msg', '邮箱格式不正确', true);
    if (next && next !== nextConfirm) return showMsg('account-msg', '两次输入的密码不一致', true);

    const currentEmail = state.user && state.user.email ? String(state.user.email).toLowerCase() : '';
    const emailChanged = email.toLowerCase() !== currentEmail;
    const passwordChanged = !!next;

    // 只有邮箱或密码变化才弹窗验证；仅改显示名称直接保存
    if (emailChanged || passwordChanged) {
      let description = '修改密码前，请输入当前密码确认身份。';
      if (emailChanged && passwordChanged) description = '修改邮箱和密码前，请输入当前密码确认身份。';
      else if (emailChanged) description = '修改邮箱前，请输入当前密码确认身份。';

      openPasswordPrompt({
        title: '验证当前密码',
        description,
        confirmText: '保存修改',
        onSubmit: async (password) => {
          const payload = { name, email, current_password: password };
          if (next) {
            payload.new_password = next;
            payload.confirm_password = nextConfirm;
          }
          await applyAccountChanges(payload);
        }
      });
      return;
    }

    // 仅修改显示名称
    saveBtn.disabled = true;
    try {
      await applyAccountChanges({ name, email });
    } catch (err) {
      showMsg('account-msg', err.message, true);
      saveBtn.disabled = false;
    }
  });
}

// ---------- 密码验证弹窗 ----------

function closePasswordModal() {
  const host = document.getElementById('password-modal-host');
  if (!host) return;
  const previousFocus = host.dataset.previousFocus ? document.getElementById(host.dataset.previousFocus) : null;
  host.innerHTML = '';
  host.dataset.previousFocus = '';
  document.body.classList.remove('modal-open');
  if (previousFocus && typeof previousFocus.focus === 'function') previousFocus.focus();
}

function openPasswordPrompt(options) {
  const opts = options || {};
  const title = opts.title || '验证当前密码';
  const description = opts.description || '';
  const confirmText = opts.confirmText || '确认';

  let host = document.getElementById('password-modal-host');
  if (!host) {
    host = document.createElement('div');
    host.id = 'password-modal-host';
    document.body.appendChild(host);
  }
  host.dataset.previousFocus = document.activeElement && document.activeElement.id ? document.activeElement.id : '';

  host.innerHTML = `
    <div class="app-modal-mask" data-password-mask>
      <div class="app-modal" role="dialog" aria-modal="true" aria-labelledby="password-modal-title">
        <header class="app-modal-head">
          <h2 id="password-modal-title">${escapeHtml(title)}</h2>
          <button type="button" class="app-modal-close" data-password-close aria-label="关闭">×</button>
        </header>
        <form class="app-modal-body" id="password-modal-form" novalidate>
          <p class="app-modal-desc">${escapeHtml(description)}</p>
          <div class="form-group">
            <label for="password-modal-input">当前密码</label>
            <input type="password" id="password-modal-input" autocomplete="current-password" placeholder="输入当前密码" />
          </div>
          <div id="password-modal-msg" role="alert" aria-live="polite"></div>
          <div class="app-modal-actions">
            <button type="button" class="btn" data-password-close>取消</button>
            <button type="submit" class="btn btn-primary" id="password-modal-confirm">${escapeHtml(confirmText)}</button>
          </div>
        </form>
      </div>
    </div>
  `;

  document.body.classList.add('modal-open');
  const input = document.getElementById('password-modal-input');
  const submit = document.getElementById('password-modal-confirm');
  const msg = document.getElementById('password-modal-msg');
  if (input) setTimeout(() => input.focus(), 0);

  host.querySelector('[data-password-mask]').addEventListener('click', e => {
    if (e.target.hasAttribute('data-password-mask')) closePasswordModal();
  });
  host.querySelectorAll('[data-password-close]').forEach(btn => {
    btn.addEventListener('click', closePasswordModal);
  });

  document.getElementById('password-modal-form').addEventListener('submit', async e => {
    e.preventDefault();
    const password = input.value;
    if (!password) {
      msg.innerHTML = '<div class="message error">请输入当前密码</div>';
      input.focus();
      return;
    }
    msg.innerHTML = '';
    submit.disabled = true;
    submit.textContent = '验证中…';
    try {
      await opts.onSubmit(password);
      closePasswordModal();
    } catch (err) {
      msg.innerHTML = `<div class="message error">${escapeHtml(err.message || '操作失败')}</div>`;
      submit.disabled = false;
      submit.textContent = confirmText;
      input.select();
    }
  });
}

// 卡片点击跳转；弹窗里的卡片先关弹窗再跳
function bindCollectionCards() {
  document.querySelectorAll('.cloud-book-card').forEach(card => {
    card.addEventListener('click', () => {
      const href = card.dataset.href;
      closeCollectionModal();
      if (href) navigate(href.replace(/^#/, ''));
    });
  });
}

// ---------- 全部书籍弹窗 ----------

function collectionSource(kind) {
  if (kind === 'history') {
    return {
      title: '历史阅读',
      items: state.history || [],
      hrefFor: book => '#/reader/' + book.id,
      badgeFor: item => relativeTime(item.last_read_at),
      emptyText: '还没有阅读记录。'
    };
  }
  return {
    title: '我的上传',
    items: state.myBooks || [],
    hrefFor: book => '#/book/' + book.id,
    badgeFor: () => '我上传',
    emptyText: '你还没有上传过书籍。'
  };
}

function openCollectionModal(kind) {
  const source = collectionSource(kind);
  const items = source.items;

  let host = document.getElementById('collection-modal-host');
  if (!host) {
    host = document.createElement('div');
    host.id = 'collection-modal-host';
    document.body.appendChild(host);
  }

  host.innerHTML = `
    <div class="collection-mask" data-collection-mask>
      <div class="collection-modal" role="dialog" aria-modal="true" aria-label="${escapeAttr(source.title)}">
        <header class="collection-modal-head">
          <h2>${CLOUD_ICON}<span>${escapeHtml(source.title)} · 全部 ${items.length} 本</span></h2>
          <button class="collection-close" data-collection-close aria-label="关闭">×</button>
        </header>
        <div class="collection-modal-body">
          ${items.length === 0
            ? `<div class="collection-empty">${escapeHtml(source.emptyText)}</div>`
            : `<ul class="collection-grid">${items.map(item => cloudBookCard(item.book, {
                href: source.hrefFor(item.book),
                badge: source.badgeFor(item)
              })).join('')}</ul>`}
        </div>
        <footer class="collection-modal-foot">
          <button class="btn" data-collection-close>关闭</button>
        </footer>
      </div>
    </div>
  `;

  host.querySelector('[data-collection-mask]').addEventListener('click', e => {
    if (e.target.hasAttribute('data-collection-mask')) closeCollectionModal();
  });
  host.querySelectorAll('[data-collection-close]').forEach(btn => {
    btn.addEventListener('click', closeCollectionModal);
  });
  bindCollectionCards();
  document.body.classList.add('modal-open');
}

function closeCollectionModal() {
  const host = document.getElementById('collection-modal-host');
  if (host) host.innerHTML = '';
  document.body.classList.remove('modal-open');
}

// ---------- 阅读器 ----------

// 记录一次阅读：历史列表按最近阅读时间排序
async function recordReading(bookId) {
  try {
    await api(`/api/books/${bookId}/progress`, { method: 'POST', body: {} });
  } catch (e) {
    // 历史记录失败不影响阅读
  }
}


async function renderReader(container) {
  const bookId = currentId();
  container.innerHTML = `<div class="loading" style="position:absolute;top:50%;left:50%"></div>`;
  try {
    const book = await api(`/api/books/${bookId}`, { method: 'GET' });
    state.currentBook = book;
    // 打开阅读器即记一次历史，失败不影响阅读
    recordReading(bookId);
    const fileUrl = `${API_BASE}/api/books/${bookId}/file`;
    container.innerHTML = `
      <div class="reader-page" id="reader-page"
           data-theme="${state.readerSettings.theme}"
           data-margin="${state.readerSettings.margin}">
        <header class="reader-topbar">
          <button class="reader-back" onclick="navigate('/book/${bookId}')" aria-label="返回详情">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
              <path d="M15 5l-7 7 7 7" />
            </svg>
          </button>
          <span class="reader-book-title">${escapeHtml(book.title)}</span>
          <span class="reader-topbar-spacer"></span>
        </header>

        <div class="reader-content" id="reader-content">
          <div id="reader-host" class="reader-text"></div>
        </div>

        <nav class="reader-bottombar">
          <button class="reader-tab" id="tab-toc" onclick="toggleReaderSheet('toc')" aria-label="目录">
            <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round">
              <path d="M4 7h16M4 12h16M4 17h11" />
            </svg>
          </button>
          <button class="reader-tab" id="tab-theme" onclick="toggleReaderSheet('theme')" aria-label="背景">
            <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-width="1.7">
              <circle cx="12" cy="12" r="8" />
              <path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor" stroke="none" />
            </svg>
          </button>
          <button class="reader-tab" id="tab-font" onclick="toggleReaderSheet('font')" aria-label="字体">
            <span class="reader-tab-glyph">A</span>
          </button>
        </nav>

        <div class="reader-sheet" id="reader-sheet">
          <div class="reader-sheet-pane" id="pane-font">
            <div class="reader-slider-row">
              <span class="reader-slider-cap">A</span>
              <input type="range" id="font-size" min="14" max="30" step="1" value="${state.readerSettings.fontSize}" />
              <span class="reader-slider-cap reader-slider-cap-lg">A</span>
            </div>
            <div class="reader-seg-row">
              <div class="reader-seg">
                <span class="reader-seg-title">边距</span>
                <div class="reader-seg-btns" id="seg-margin">
                  <button data-value="narrow">小</button>
                  <button data-value="normal">中</button>
                  <button data-value="wide">大</button>
                </div>
              </div>
              <div class="reader-seg">
                <span class="reader-seg-title">行距</span>
                <div class="reader-seg-btns" id="seg-lineheight">
                  <button data-value="1.6">紧</button>
                  <button data-value="1.9">中</button>
                  <button data-value="2.2">松</button>
                </div>
              </div>
            </div>
            <div class="reader-select-row">
              <label for="font-family">字体</label>
              <select id="font-family">
                <option value="Noto Sans SC" ${state.readerSettings.fontFamily === 'Noto Sans SC' ? 'selected' : ''}>黑体</option>
                <option value="serif" ${state.readerSettings.fontFamily === 'serif' ? 'selected' : ''}>宋体</option>
                <option value="monospace" ${state.readerSettings.fontFamily === 'monospace' ? 'selected' : ''}>等宽</option>
              </select>
            </div>
            <div class="reader-slider-row">
              <span class="reader-slider-cap">图片</span>
              <input type="range" id="img-scale" min="50" max="200" step="10" value="${state.readerSettings.imgScale}" />
              <span class="reader-slider-cap" id="img-scale-value">${state.readerSettings.imgScale}%</span>
            </div>
          </div>

          <div class="reader-sheet-pane" id="pane-theme">
            <div class="reader-sheet-label">颜色</div>
            <div class="reader-swatches" id="theme-swatches">
              <button data-theme="white" aria-label="白色" style="--sw-bg:#ffffff"></button>
              <button data-theme="paper" aria-label="纸黄" style="--sw-bg:#f7f1e3"></button>
              <button data-theme="green" aria-label="豆绿" style="--sw-bg:#cfe7d4"></button>
              <button data-theme="dark" aria-label="夜间" style="--sw-bg:#1e2229"></button>
            </div>
          </div>

          <div class="reader-sheet-pane" id="pane-toc">
            <div class="reader-sheet-label">目录</div>
            <div class="reader-toc" id="reader-toc"></div>
          </div>
        </div>
      </div>
    `;

    const host = document.getElementById('reader-host');
    applyReaderStyles();
    bindReaderControls();

    if (book.format === 'epub') {
      await renderEpub(fileUrl, host, bookId);
    } else if (book.format === 'pdf') {
      await renderPdf(fileUrl, host, bookId);
    } else if (book.format === 'docx') {
      await renderDocx(fileUrl, host, bookId);
    } else if (book.format === 'txt') {
      await renderTxt(fileUrl, host, bookId);
    } else {
      host.innerHTML = `<div class="empty-state"><h3>暂不支持在线阅读的格式</h3><p>请下载后阅读</p></div>`;
    }

    buildReaderToc(host);
  } catch (err) {
    container.innerHTML = `<div class="container" style="padding-top:64px"><div class="message error">加载失败：${escapeHtml(err.message)}</div></div>`;
  }
}

function toggleReaderSheet(which) {
  const sheet = document.getElementById('reader-sheet');
  if (!sheet) return;
  const panes = { font: 'pane-font', theme: 'pane-theme', toc: 'pane-toc' };
  const tabs = { font: 'tab-font', theme: 'tab-theme', toc: 'tab-toc' };
  if (sheet.classList.contains('open') && sheet.getAttribute('data-pane') === which) {
    closeReaderSheet();
    return;
  }
  sheet.classList.add('open');
  sheet.setAttribute('data-pane', which);
  Object.keys(panes).forEach(key => {
    const pane = document.getElementById(panes[key]);
    const tab = document.getElementById(tabs[key]);
    const on = key === which;
    if (pane) pane.classList.toggle('active', on);
    if (tab) tab.classList.toggle('active', on);
  });
}

function closeReaderSheet() {
  const sheet = document.getElementById('reader-sheet');
  if (sheet) {
    sheet.classList.remove('open');
    sheet.removeAttribute('data-pane');
  }
  ['tab-font', 'tab-theme', 'tab-toc'].forEach(id => {
    const tab = document.getElementById(id);
    if (tab) tab.classList.remove('active');
  });
}

function syncReaderSegments() {
  const margin = document.getElementById('seg-margin');
  if (margin) {
    Array.prototype.forEach.call(margin.querySelectorAll('button'), btn => {
      btn.classList.toggle('active', btn.dataset.value === state.readerSettings.margin);
    });
  }
  const lineHeight = document.getElementById('seg-lineheight');
  if (lineHeight) {
    Array.prototype.forEach.call(lineHeight.querySelectorAll('button'), btn => {
      btn.classList.toggle('active', parseFloat(btn.dataset.value) === state.readerSettings.lineHeight);
    });
  }
}

function syncReaderSwatches() {
  const wrap = document.getElementById('theme-swatches');
  if (!wrap) return;
  Array.prototype.forEach.call(wrap.querySelectorAll('button'), btn => {
    btn.classList.toggle('active', btn.dataset.theme === state.readerSettings.theme);
  });
}

function bindReaderControls() {
  const fontSize = document.getElementById('font-size');
  const imgScale = document.getElementById('img-scale');
  const imgScaleValue = document.getElementById('img-scale-value');
  const fontFamily = document.getElementById('font-family');

  const persist = () => {
    localStorage.setItem('readerSettings', JSON.stringify(state.readerSettings));
    applyReaderStyles();
  };

  if (fontSize) {
    fontSize.addEventListener('input', () => {
      state.readerSettings.fontSize = parseInt(fontSize.value, 10);
      persist();
    });
  }

  if (imgScale) {
    imgScale.addEventListener('input', () => {
      state.readerSettings.imgScale = parseInt(imgScale.value, 10);
      if (imgScaleValue) imgScaleValue.textContent = imgScale.value + '%';
      persist();
    });
  }

  if (fontFamily) {
    fontFamily.addEventListener('change', () => {
      state.readerSettings.fontFamily = fontFamily.value;
      persist();
    });
  }

  const segMargin = document.getElementById('seg-margin');
  if (segMargin) {
    segMargin.addEventListener('click', event => {
      const btn = event.target.closest('button');
      if (!btn || !btn.dataset.value) return;
      state.readerSettings.margin = btn.dataset.value;
      syncReaderSegments();
      persist();
    });
  }

  const segLineHeight = document.getElementById('seg-lineheight');
  if (segLineHeight) {
    segLineHeight.addEventListener('click', event => {
      const btn = event.target.closest('button');
      if (!btn || !btn.dataset.value) return;
      state.readerSettings.lineHeight = parseFloat(btn.dataset.value);
      syncReaderSegments();
      persist();
    });
  }

  const swatches = document.getElementById('theme-swatches');
  if (swatches) {
    swatches.addEventListener('click', event => {
      const btn = event.target.closest('button');
      if (!btn || !btn.dataset.theme) return;
      state.readerSettings.theme = btn.dataset.theme;
      syncReaderSwatches();
      persist();
    });
  }

  const content = document.getElementById('reader-content');
  if (content) content.addEventListener('click', closeReaderSheet);

  syncReaderSegments();
  syncReaderSwatches();
}

function applyReaderStyles() {
  const page = document.getElementById('reader-page');
  const host = document.getElementById('reader-host');
  if (!page || !host) return;
  const settings = state.readerSettings;
  page.setAttribute('data-theme', settings.theme);
  page.setAttribute('data-margin', settings.margin || 'normal');
  host.style.fontSize = settings.fontSize + 'px';
  host.style.lineHeight = settings.lineHeight;
  host.style.fontFamily = settings.fontFamily;
  // 图片缩放：以阅读区宽度为 100%
  host.style.setProperty('--img-scale', (settings.imgScale || 100) / 100);
}

// 依据渲染出的章节标题生成目录
function buildReaderToc(host) {
  const toc = document.getElementById('reader-toc');
  const tab = document.getElementById('tab-toc');
  if (!toc || !host) return;
  const titles = host.querySelectorAll('.epub-chapter-title');
  if (titles.length === 0) {
    if (tab) {
      tab.disabled = true;
      tab.setAttribute('title', '本书没有章节信息');
    }
    toc.innerHTML = '<div class="reader-toc-empty">本书没有分章信息</div>';
    return;
  }
  let html = '';
  Array.prototype.forEach.call(titles, (el, index) => {
    const chapter = el.closest('.epub-chapter');
    const id = 'reader-ch-' + index;
    if (chapter) chapter.id = id;
    html += '<button class="reader-toc-item" data-target="' + id + '">' + escapeHtml(el.textContent) + '</button>';
  });
  toc.innerHTML = html;
  toc.onclick = event => {
    const btn = event.target.closest('.reader-toc-item');
    if (!btn) return;
    const target = document.getElementById(btn.dataset.target);
    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    closeReaderSheet();
  };
}

// EPUB rendering (server-side extraction)
async function renderEpub(url, host, bookId) {
  try {
    const data = await api(`/api/books/${bookId}/content`, { method: 'GET' });
    if (data.error) throw new Error(data.error);
    if (data.chapters && data.chapters.length > 0) {
      let html = '';
      for (const ch of data.chapters) {
        html += '<div class="epub-chapter"><h2 class="epub-chapter-title">' + escapeHtml(ch.title) + '</h2>';
        // Extract body content from XHTML
        var bodyMatch = ch.html.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
        var content = bodyMatch ? bodyMatch[1] : ch.html;
        // Remove script/style/link tags and XML/DOCTYPE declarations
        content = content.replace(/<script[\s\S]*?<\/script>/gi, '');
        content = content.replace(/<style[\s\S]*?<\/style>/gi, '');
        content = content.replace(/<link[^>]*>/gi, '');
        content = content.replace(/<\?xml[^>]*>/gi, '');
        content = content.replace(/<!DOCTYPE[^>]*>/gi, '');
        html += content + '</div>';
      }
      host.innerHTML = html;
    } else {
      host.innerHTML = '<div class="empty-state"><h3>无法解析 EPUB 内容</h3><p>该文件可能格式异常</p></div>';
    }
  } catch (err) {
    host.innerHTML = '<div class="empty-state"><h3>EPUB 加载失败</h3><p>' + escapeHtml(err.message) + '</p></div>';
  }
}

// PDF rendering
async function renderPdf(url, host) {
  host.innerHTML = '';
  pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js';
  const res = await fetch(url, { headers: { 'Authorization': `Bearer ${state.token}` } });
  const buffer = await res.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: buffer }).promise;
  // 以容器宽度为基准渲染，并按设备像素比提升清晰度，放大后依然清晰
  const containerWidth = host.clientWidth || window.innerWidth || 800;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i);
    const base = page.getViewport({ scale: 1 });
    const fitScale = Math.max(0.5, Math.min(3, (containerWidth / base.width) * dpr));
    const viewport = page.getViewport({ scale: fitScale });
    const canvas = document.createElement('canvas');
    canvas.className = 'pdf-page';
    const context = canvas.getContext('2d');
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    host.appendChild(canvas);
    await page.render({ canvasContext: context, viewport }).promise;
  }
}

// DOCX rendering
async function renderDocx(url, host) {
  const res = await fetch(url, { headers: { 'Authorization': `Bearer ${state.token}` } });
  const arrayBuffer = await res.arrayBuffer();
  const result = await mammoth.convertToHtml({ arrayBuffer }, { styleMap: ['p => p'] });
  host.innerHTML = result.value;
}

// TXT rendering：正文由服务端按实际编码解码，避免浏览器按 UTF-8 强解导致乱码
async function renderTxt(url, host, bookId) {
  const data = await api(`/api/books/${bookId}/content`, { method: 'GET' });
  const text = typeof data === 'string' ? data : (data.text || '');
  const normalized = text.replace(/\r\n?/g, '\n');
  const paragraphs = normalized
    .split(/\n\s*\n+/)
    .filter(p => p.trim() !== '')
    .map(p => `<p>${escapeHtml(p).replace(/\n/g, '<br>')}</p>`)
    .join('');
  host.innerHTML = paragraphs || '<p>（正文为空）</p>';
}

// 刷新页面后凭本地令牌取回用户信息，供顶栏与权限判断使用
async function restoreSession() {
  if (!state.token) return;
  try {
    const data = await api('/api/auth/me', { method: 'GET' });
    state.user = data.user;
  } catch (e) {
    state.token = null;
    state.user = null;
    localStorage.removeItem('token');
  }
}

// Init
// 账户页的「查看全部」由事件委托处理，重绘后无需重新绑定
document.addEventListener('click', event => {
  const trigger = event.target.closest('[data-open-collection]');
  if (!trigger) return;
  event.preventDefault();
  openCollectionModal(trigger.dataset.openCollection);
});

// Esc 关闭弹窗
document.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    closePasswordModal();
    closeSeriesModal();
    closeCollectionModal();
    closeDialog();
  }
});

window.addEventListener('hashchange', render);
window.addEventListener('load', async () => {
  await restoreSession();
  render();
});
