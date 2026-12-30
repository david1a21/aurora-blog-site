/* Aurora Blog 前台交互 */
(() => {
  'use strict';

  const API_BASE = window.AURORA_API_BASE || '';
  const STATIC_DATA = window.AURORA_STATIC_DATA || null;

  function apiUrl(path) {
    return `${API_BASE}${path}`;
  }

  function mediaUrl(url) {
    if (!url) return '';
    if (/^(?:https?:|data:|blob:)/i.test(url)) return url;
    if (url.startsWith('/api/')) return apiUrl(url);
    return url;
  }

  function staticResponse(pathname, params) {
    const now = Date.now();
    const published = (STATIC_DATA.posts || []).filter((post) => {
      return post.status === 'published' ||
        (post.status === 'scheduled' && Number(post.publishedAt) <= now);
    });

    if (pathname === '/api/settings') {
      return { settings: STATIC_DATA.settings || {} };
    }

    if (pathname === '/api/categories') {
      return { categories: STATIC_DATA.categories || [] };
    }

    if (pathname === '/api/tags') {
      return { tags: STATIC_DATA.tags || [] };
    }

    const postMatch = pathname.match(/^\/api\/posts\/([^/]+)$/);
    if (postMatch) {
      const slug = decodeURIComponent(postMatch[1]);
      const post = published.find((item) => item.slug === slug);
      if (!post) throw new Error('文章不存在或尚未发布。');
      return { post };
    }

    if (pathname === '/api/posts') {
      const q = (params.get('q') || '').trim().toLowerCase();
      const category = params.get('category') || '';
      const tag = params.get('tag') || '';
      const page = Math.max(1, Number(params.get('page')) || 1);
      const limit = Math.min(24, Math.max(1, Number(params.get('limit')) || 8));

      const filtered = published.filter((post) => {
        if (category && post.category !== category) return false;
        if (tag && !(post.tags || []).includes(tag)) return false;
        if (q) {
          const haystack = `${post.title || ''} ${post.excerpt || ''} ${post.content || ''}`.toLowerCase();
          if (!haystack.includes(q)) return false;
        }
        return true;
      }).sort((a, b) => {
        if (Boolean(a.featured) !== Boolean(b.featured)) return a.featured ? -1 : 1;
        return Number(b.publishedAt || 0) - Number(a.publishedAt || 0);
      });

      const total = filtered.length;
      const start = (page - 1) * limit;
      return {
        posts: filtered.slice(start, start + limit).map((post) => {
          const { content, ...summary } = post;
          return summary;
        }),
        pagination: { page, limit, total, totalPages: Math.ceil(total / limit) }
      };
    }

    throw new Error('静态镜像中没有这个接口。');
  }

  const app = document.getElementById('app');
  const header = document.getElementById('siteHeader');
  const menuToggle = document.getElementById('menuToggle');
  const mobileMenu = document.getElementById('mobileMenu');
  const themeToggle = document.getElementById('themeToggle');
  const progress = document.getElementById('readingProgress');
  const toastStack = document.getElementById('toastStack');

  const state = {
    settings: null,
    list: { q: '', category: '', tag: '', page: 1, limit: 8 },
    searchTimer: null,
    tocObserver: null
  };

  initTheme();
  bindChrome();
  window.addEventListener('hashchange', router);
  router();

  function initTheme() {
    const saved = localStorage.getItem('aurora-theme');
    const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    document.documentElement.dataset.theme = saved || (prefersDark ? 'dark' : 'light');
  }

  function bindChrome() {
    themeToggle.addEventListener('click', () => {
      const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
      document.documentElement.dataset.theme = next;
      localStorage.setItem('aurora-theme', next);
      toast(next === 'dark' ? '已切换到深色模式' : '已切换到浅色模式');
    });

    menuToggle.addEventListener('click', () => {
      const open = mobileMenu.classList.toggle('open');
      document.body.classList.toggle('menu-open', open);
      menuToggle.setAttribute('aria-expanded', String(open));
    });

    mobileMenu.addEventListener('click', (event) => {
      if (event.target.tagName === 'A') closeMenu();
    });

    window.addEventListener('scroll', onScroll, { passive: true });
    document.addEventListener('click', onGlobalClick);
  }

  function closeMenu() {
    mobileMenu.classList.remove('open');
    document.body.classList.remove('menu-open');
    menuToggle.setAttribute('aria-expanded', 'false');
  }

  function onScroll() {
    header.classList.toggle('scrolled', window.scrollY > 12);
    updateReadingProgress();
  }

  function updateReadingProgress() {
    const article = document.querySelector('.article-content');
    if (!article) {
      progress.style.width = '0%';
      return;
    }
    const rect = article.getBoundingClientRect();
    const total = article.offsetHeight - window.innerHeight * 0.55;
    const passed = Math.min(Math.max(-rect.top + window.innerHeight * 0.25, 0), Math.max(total, 1));
    progress.style.width = `${Math.min(100, (passed / total) * 100)}%`;
  }

  async function onGlobalClick(event) {
    const actionEl = event.target.closest('[data-action]');
    if (!actionEl) return;
    const action = actionEl.dataset.action;

    if (action === 'copy-link') {
      const url = `${location.origin}${location.pathname}#/post/${actionEl.dataset.slug}`;
      try {
        await navigator.clipboard.writeText(url);
        toast('文章链接已复制');
      } catch {
        toast('复制失败，请手动复制地址栏链接', 'error');
      }
    }

    if (action === 'filter-category') {
      state.list.category = actionEl.dataset.value || '';
      state.list.tag = '';
      state.list.page = 1;
      router();
    }

    if (action === 'filter-tag') {
      event.preventDefault();
      state.list.tag = actionEl.dataset.value || '';
      state.list.category = '';
      state.list.page = 1;
      location.hash = '#/posts';
      if (location.hash === '#/posts') renderList();
    }

    if (action === 'clear-filters') {
      state.list = { q: '', category: '', tag: '', page: 1, limit: 8 };
      router();
    }

    if (action === 'page') {
      const page = Number(actionEl.dataset.page);
      if (page > 0) {
        state.list.page = page;
        renderList();
      }
    }

    if (action === 'reload') {
      location.reload();
    }
  }

  async function router() {
    closeMenu();
    progress.style.width = '0%';
    if (state.tocObserver) state.tocObserver.disconnect();

    const hash = location.hash || '#/';
    updateNavActive(hash);

    try {
      if (hash.startsWith('#/post/')) {
        const slug = decodeURIComponent(hash.replace('#/post/', '').split('?')[0]);
        await renderPost(slug);
      } else if (hash.startsWith('#/posts')) {
        await renderList();
      } else if (hash.startsWith('#/about')) {
        await renderAbout();
      } else {
        await renderHome();
      }
    } catch (error) {
      app.innerHTML = errorState(error.message);
      revealAll();
    }
    window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
  }

  function updateNavActive(hash) {
    document.querySelectorAll('[data-route]').forEach((link) => {
      const route = link.dataset.route;
      link.classList.toggle('active', route === '/' ? hash === '#/' : hash.startsWith(`#${route}`));
    });
  }

  async function getSettings() {
    if (state.settings) return state.settings;
    const data = await api('/api/settings');
    state.settings = data.settings;
    applySettings(state.settings);
    return state.settings;
  }

  function applySettings(s) {
    document.title = s.siteTitle || 'Aurora Blog';
    setText('brandTitle', s.siteTitle || 'Aurora');
    setText('brandTagline', s.heroEyebrow || 'PERSONAL JOURNAL');
    setText('footerTitle', s.siteTitle || 'Aurora Blog');
    setText('footerText', s.tagline || '');
    const year = new Date().getFullYear();
    setText('copyright', (s.footer || '© {year} Aurora Blog').replaceAll('{year}', year));
  }

  function setText(id, text) {
    const el = document.getElementById(id);
    if (el) el.textContent = text;
  }

  async function renderHome() {
    app.innerHTML = `<div class="container"><div class="page-loader show"><span></span><span></span><span></span></div></div>`;
    const [settings, postsData, categoriesData, tagsData] = await Promise.all([
      getSettings(),
      api('/api/posts?limit=4'),
      api('/api/categories'),
      api('/api/tags')
    ]);

    const posts = postsData.posts || [];
    const featured = posts.find((p) => p.featured) || posts[0];
    const rest = posts.filter((p) => p.id !== featured?.id).slice(0, 3);

    app.innerHTML = `
      <div class="page">
        <section class="hero container">
          <p class="hero-eyebrow reveal">${esc(settings.heroEyebrow || 'PERSONAL JOURNAL')}</p>
          <h1 class="reveal" style="--delay:.08s">${formatHeroTitle(settings.heroTitle)}</h1>
          <p class="hero-sub reveal" style="--delay:.16s">${esc(settings.heroSubtitle || settings.description || '')}</p>
          <div class="hero-actions reveal" style="--delay:.24s">
            <a class="btn btn-primary" href="#/posts">开始阅读
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M5 12h14M13 6l6 6-6 6"/></svg>
            </a>
          </div>
          <div class="hero-meta reveal" style="--delay:.32s">
            <div><strong>${postsData.pagination?.total ?? posts.length}</strong><span>已发布文章</span></div>
            <div><strong>${categoriesData.categories?.length || 0}</strong><span>内容分类</span></div>
            <div><strong>${tagsData.tags?.length || 0}</strong><span>文章标签</span></div>
          </div>
        </section>

        <section class="container">
          <div class="section-head reveal">
            <div>
              <h2>最新文章</h2>
              <p>记录学习、项目与生活里的缓慢成长。</p>
            </div>
            <a class="text-link" href="#/posts">查看全部 →</a>
          </div>
          ${posts.length ? `
            <div class="post-grid">
              ${featured ? postCard(featured, true) : ''}
              ${rest.map((p, i) => postCard(p, false, i * .08)).join('')}
            </div>
          ` : `<div class="empty-state">
            <div class="empty-icon">✦</div>
            <h3>文章正在准备中</h3>
            <p>第一篇内容会很快出现在这里。</p>
          </div>`}
        </section>
      </div>
    `;
    revealAll();
  }

  function formatHeroTitle(title) {
    const text = title || '把日常写成星光。';
    const parts = text.split(/[，,。.!?！？\n]/).filter(Boolean);
    if (parts.length <= 1) return `${esc(text)}`;
    return `${esc(parts[0])}，<br><span class="gradient-text">${esc(parts.slice(1).join(''))}</span>`;
  }

  async function renderList() {
    const s = state.list;
    app.innerHTML = `
      <div class="page container">
        <section class="page-hero">
          <h1 class="reveal">全部文章</h1>
          <p class="reveal" style="--delay:.08s">按主题、标签或关键词寻找你感兴趣的内容。</p>
        </section>
        <div class="filter-panel reveal" style="--delay:.14s">
          <label class="search-box">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
            <input id="postSearch" type="search" placeholder="搜索标题、摘要或正文…" value="${esc(s.q)}" autocomplete="off" />
          </label>
          <div class="filter-row" id="categoryPills"></div>
        </div>
        <div id="listContent"><div class="post-grid">${Array.from({ length: 4 }, () => '<div class="skeleton-card"></div>').join('')}</div></div>
      </div>
    `;

    const [data, categoriesData] = await Promise.all([
      fetchPosts(),
      api('/api/categories')
    ]);

    const pills = document.getElementById('categoryPills');
    const categories = categoriesData.categories || [];
    pills.innerHTML = `
      <button class="pill ${!s.category && !s.tag ? 'active' : ''}" data-action="filter-category" data-value="">全部</button>
      ${categories.map((c) => `
        <button class="pill ${s.category === c.name ? 'active' : ''}" data-action="filter-category" data-value="${esc(c.name)}">${esc(c.name)}</button>
      `).join('')}
      ${s.tag ? `<button class="pill active" data-action="filter-tag" data-value=""># ${esc(s.tag)} ✕</button>` : ''}
    `;

    const input = document.getElementById('postSearch');
    input?.addEventListener('input', (event) => {
      clearTimeout(state.list.searchTimer);
      state.list.searchTimer = setTimeout(() => {
        s.q = event.target.value.trim();
        s.page = 1;
        fetchPosts().then(renderPosts).catch((e) => {
          document.getElementById('listContent').innerHTML = errorState(e.message);
        });
      }, 260);
    });

    renderPosts(data);
    revealAll();
  }

  async function fetchPosts() {
    const s = state.list;
    const params = new URLSearchParams({ page: String(s.page), limit: String(s.limit) });
    if (s.q) params.set('q', s.q);
    if (s.category) params.set('category', s.category);
    if (s.tag) params.set('tag', s.tag);
    return api(`/api/posts?${params}`);
  }

  function renderPosts(data) {
    const target = document.getElementById('listContent');
    if (!target) return;
    const posts = data.posts || [];
    const { page, totalPages, total } = data.pagination || {};

    if (!posts.length) {
      target.innerHTML = emptyHtml('没有找到匹配文章', '换个关键词，或清除筛选条件试试。', '#/posts', '清除筛选', 'clear-filters');
      return;
    }

    target.innerHTML = `
      <p class="result-info">共 ${total} 篇文章</p>
      <div class="post-grid">
        ${posts.map((p, i) => postCard(p, false, i * .05)).join('')}
      </div>
      ${totalPages > 1 ? `
        <div class="pagination">
          <button data-action="page" data-page="${page - 1}" ${page <= 1 ? 'disabled' : ''}>←</button>
          <span class="page-current">${page} / ${totalPages}</span>
          <button data-action="page" data-page="${page + 1}" ${page >= totalPages ? 'disabled' : ''}>→</button>
        </div>
      ` : ''}
    `;
    revealAll();
  }

  async function renderPost(slug) {
    app.innerHTML = `<div class="container"><div class="page-loader show"><span></span><span></span><span></span></div></div>`;
    const data = await api(`/api/posts/${encodeURIComponent(slug)}`);
    const post = data.post;
    const html = renderMarkdown(post.content || '');
    const readingMinutes = Math.max(1, Math.round((post.content || '').length / 420));

    app.innerHTML = `
      <article class="page">
        <header class="article-hero container">
          <div class="post-meta reveal">
            <span class="category-badge">${esc(post.category || '未分类')}</span>
            <span>${formatDate(post.publishedAt)}</span>
            <span class="dot"></span>
            <span>${readingMinutes} 分钟阅读</span>
            <span class="dot"></span>
            <span>${post.views || 0} 次阅读</span>
          </div>
          <h1 class="reveal" style="--delay:.08s">${esc(post.title)}</h1>
          ${post.excerpt ? `<p class="article-excerpt reveal" style="--delay:.16s">${esc(post.excerpt)}</p>` : ''}
        </header>

        ${post.cover ? `<div class="article-cover reveal"><img src="${esc(mediaUrl(post.cover))}" alt="${esc(post.title)}"></div>` : ''}

        <div class="article-layout container">
          <div class="article-content prose reveal" style="--delay:.18s" id="articleContent">${html}</div>
          <aside class="article-aside">
            <nav class="toc" id="toc"><h4>目录</h4><div id="tocList"></div></nav>
          </aside>
        </div>

        <div class="container">
          <div class="article-tags post-tags">
            ${(post.tags || []).map((tag) => `<a class="tag-chip" href="#/posts" data-action="filter-tag" data-value="${esc(tag)}">#${esc(tag)}</a>`).join('')}
          </div>
          <div class="article-actions">
            <a class="btn btn-ghost" href="#/posts">← 返回文章列表</a>
            <button class="btn btn-primary" data-action="copy-link" data-slug="${esc(post.slug)}">复制文章链接</button>
          </div>
        </div>
      </article>
    `;

    buildToc();
    revealAll();
    updateReadingProgress();
  }

  function buildToc() {
    const content = document.getElementById('articleContent');
    const tocList = document.getElementById('tocList');
    if (!content || !tocList) return;
    const headings = [...content.querySelectorAll('h2, h3')];
    if (!headings.length) {
      tocList.innerHTML = '<p style="color:var(--faint);font-size:13px;margin:0">本文暂无目录</p>';
      return;
    }

    tocList.innerHTML = headings.map((h, i) => {
      const id = h.id || `heading-${i}`;
      h.id = id;
      return `<a href="#${id}" class="${h.tagName === 'H3' ? 'level-3' : ''}" data-toc="${id}">${esc(h.textContent)}</a>`;
    }).join('');

    const links = [...tocList.querySelectorAll('a')];
    if (!('IntersectionObserver' in window)) return;
    state.tocObserver = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          links.forEach((a) => a.classList.toggle('active', a.dataset.toc === entry.target.id));
        }
      });
    }, { rootMargin: '-20% 0px -70% 0px' });
    headings.forEach((h) => state.tocObserver.observe(h));
  }

  async function renderAbout() {
    const s = await getSettings();
    app.innerHTML = `
      <div class="page container">
        <section class="about-card reveal">
          <h1>${esc(s.aboutTitle || '关于')}</h1>
          <div class="about-content">${esc(s.about || '')}</div>
          <div class="about-links">
            ${s.socialEmail ? `<a class="btn btn-primary" href="mailto:${esc(s.socialEmail)}">联系我</a>` : ''}
            ${s.socialGithub ? `<a class="btn btn-ghost" target="_blank" rel="noopener" href="${esc(s.socialGithub)}">GitHub</a>` : ''}
            ${s.socialX ? `<a class="btn btn-ghost" target="_blank" rel="noopener" href="${esc(s.socialX)}">X / Twitter</a>` : ''}
          </div>
        </section>
      </div>
    `;
    revealAll();
  }

  function postCard(post, featured = false, delay = 0) {
    const tags = (post.tags || []).slice(0, 3);
    return `
      <article class="post-card reveal ${featured ? 'featured' : ''}" style="--delay:${delay}s">
        ${coverHtml(post)}
        <div class="post-body">
          <div class="post-meta">
            <span class="category-badge">${esc(post.category || '未分类')}</span>
            <span>${formatDate(post.publishedAt)}</span>
            <span class="dot"></span>
            <span>${post.views || 0} 阅读</span>
          </div>
          <h3 class="post-title"><a href="#/post/${encodeURIComponent(post.slug)}">${esc(post.title)}</a></h3>
          <p class="post-excerpt">${esc(post.excerpt || '')}</p>
          <div class="post-tags">
            ${tags.map((tag) => `<a class="tag-chip" href="#/posts" data-action="filter-tag" data-value="${esc(tag)}">#${esc(tag)}</a>`).join('')}
          </div>
        </div>
      </article>
    `;
  }

  function coverHtml(post) {
    if (post.cover) {
      return `<div class="post-cover"><img loading="lazy" src="${esc(mediaUrl(post.cover))}" alt="${esc(post.title)}"></div>`;
    }
    const gradients = [
      'linear-gradient(135deg,#6d5dfc,#22d3ee)',
      'linear-gradient(135deg,#0f766e,#84cc16)',
      'linear-gradient(135deg,#be185d,#f97316)',
      'linear-gradient(135deg,#1d4ed8,#8b5cf6)',
      'linear-gradient(135deg,#334155,#06b6d4)'
    ];
    const index = hashString(post.category || post.title || 'A') % gradients.length;
    const initial = (post.category || post.title || 'A').trim().slice(0, 1);
    return `
      <div class="post-cover" style="background:${gradients[index]}">
        <span class="cover-placeholder"><span class="cover-initial">${esc(initial)}</span></span>
      </div>
    `;
  }

  function emptyHtml(title, description, href = '#/posts', button = '清除筛选', action = '') {
    return `
      <div class="empty-state">
        <div class="empty-icon">✦</div>
        <h3>${esc(title)}</h3>
        <p>${esc(description)}</p>
        ${!button ? '' : action
          ? `<button class="btn btn-primary" data-action="${action}">${esc(button)}</button>`
          : `<a class="btn btn-primary" href="${href}">${esc(button)}</a>`}
      </div>
    `;
  }

  function errorState(message) {
    return `<div class="container"><div class="empty-state">
      <div class="empty-icon">!</div>
      <h3>内容加载失败</h3>
      <p>${esc(message || '请确认服务已启动，然后刷新页面。')}</p>
      <button class="btn btn-primary" data-action="reload">重新加载</button>
    </div></div>`;
  }

  function revealAll() {
    requestAnimationFrame(() => {
      const items = document.querySelectorAll('.reveal:not(.in)');
      if (!('IntersectionObserver' in window)) {
        items.forEach((el) => el.classList.add('in'));
        return;
      }
      const observer = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('in');
            observer.unobserve(entry.target);
          }
        });
      }, { threshold: .08, rootMargin: '0px 0px -30px 0px' });
      items.forEach((el) => observer.observe(el));
    });
  }

  function renderMarkdown(content) {
    if (!window.marked || !window.DOMPurify) {
      return `<pre>${esc(content)}</pre>`;
    }
    marked.setOptions({ gfm: true, breaks: true });
    const raw = marked.parse(content || '');
    const clean = DOMPurify.sanitize(raw, {
      ADD_ATTR: ['target', 'rel'],
      ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto|tel|data):|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i
    });
    const template = document.createElement('template');
    template.innerHTML = clean;
    template.content.querySelectorAll('a[href^="http"]').forEach((a) => {
      a.setAttribute('target', '_blank');
      a.setAttribute('rel', 'noopener noreferrer');
    });
    template.content.querySelectorAll('img[src]').forEach((img) => {
      const src = img.getAttribute('src');
      if (src && src.startsWith('/api/')) img.setAttribute('src', mediaUrl(src));
    });
    return template.innerHTML;
  }

  async function api(path, options = {}) {
    const method = (options.method || 'GET').toUpperCase();
    if (STATIC_DATA && method === 'GET') {
      const [pathname, query = ''] = path.split('?');
      return staticResponse(pathname, new URLSearchParams(query));
    }

    const response = await fetch(apiUrl(path), {
      ...options,
      headers: options.body ? { 'Content-Type': 'application/json' } : {},
      credentials: API_BASE ? 'omit' : 'same-origin',
      body: options.body ? JSON.stringify(options.body) : undefined
    });
    let data = {};
    try { data = await response.json(); } catch { /* ignore */ }
    if (!response.ok) throw new Error(data.error || `请求失败（${response.status}）`);
    return data;
  }

  function toast(message, type = 'info') {
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = message;
    toastStack.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateY(10px)';
      setTimeout(() => el.remove(), 280);
    }, 2600);
  }

  function formatDate(ts) {
    if (!ts) return '未发布';
    return new Date(Number(ts)).toLocaleDateString('zh-CN', {
      year: 'numeric', month: 'long', day: 'numeric'
    });
  }

  function hashString(str) {
    let hash = 0;
    for (let i = 0; i < str.length; i += 1) hash = (hash * 31 + str.charCodeAt(i)) >>> 0;
    return hash;
  }

  function esc(value) {
    return String(value ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');
  }
})();
