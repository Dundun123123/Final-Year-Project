(() => {
  const list = document.querySelector('#course-list');
  const search = document.querySelector('#course-search');
  const sort = document.querySelector('#course-sort');
  const status = document.querySelector('#courses-status');
  const retry = document.querySelector('#courses-retry');
  const account = document.querySelector('#course-account');
  const viewButtons = [...document.querySelectorAll('[data-view]')];
  let courses = [];
  let loading = true;
  let loadError = false;
  const chinese = () => localStorage.getItem('knowledge-island-language') !== 'en';

  function renderCourses() {
    if (loading) { status.textContent = chinese() ? '正在加载课程…' : 'Loading courses…'; return; }
    if (loadError) { status.textContent = chinese() ? '无法加载课程，请重试。' : 'Could not load your courses.'; return; }
    const query = search.value.trim().toLocaleLowerCase();
    const matched = courses.filter(course => [course.subject, ...course.files.map(file => file.file_name)]
      .some(value => value.toLocaleLowerCase().includes(query)));
    matched.sort(sort.value === 'name'
      ? (a, b) => a.subject.localeCompare(b.subject)
      : (a, b) => b.latest.localeCompare(a.latest));
    status.textContent = matched.length ? '' : query ? (chinese() ? '没有符合搜索条件的课程。' : 'No courses match your search.') : (chinese() ? '导入 PDF，建立第一门课程。' : 'Import a PDF to add your first course.');
    list.replaceChildren(...matched.map(course => {
      const item = document.createElement('li');
      const card = document.createElement('a');
      card.className = 'course-card';
      const match = query && course.files.find(file => file.file_name.toLocaleLowerCase().includes(query));
      card.href = '/app?' + new URLSearchParams({file: (match || course.files[0]).file_id, subject: course.subject});
      const mark = document.createElement('span');
      mark.className = 'course-mark';
      mark.textContent = (match || course.files[0]).file_name;
      const title = document.createElement('strong');
      title.className = 'course-label';
      title.textContent = course.subject;
      const meta = document.createElement('span');
      meta.className = 'course-meta';
      const date = new Date(course.latest);
      const label = Number.isNaN(date.getTime()) ? '' : ' · ' + date.toLocaleDateString(chinese() ? 'zh-CN' : 'en', {day:'numeric', month:'short', year:'numeric'});
      meta.textContent = course.files.length + (chinese() ? ' 份 PDF' : course.files.length === 1 ? ' PDF' : ' PDFs') + label;
      card.append(title, mark, meta);
      item.append(card);
      return item;
    }));
  }

  async function loadCourses() {
    retry.hidden = true;
    loading = true;
    loadError = false;
    renderCourses();
    try {
      const response = await fetch('/api/files', {cache: 'no-store'});
      if (!response.ok) throw new Error('Could not load your courses.');
      const grouped = new Map();
      for (const file of await response.json()) {
        const subject = file.subject || (chinese() ? '未分类' : 'Unassigned');
        if (!grouped.has(subject)) grouped.set(subject, {subject, files: [], latest: ''});
        const course = grouped.get(subject);
        course.files.push(file);
        if (file.upload_time > course.latest) course.latest = file.upload_time;
      }
      courses = [...grouped.values()];
      loading = false;
      renderCourses();
    } catch {
      loading = false;
      loadError = true;
      renderCourses();
      retry.hidden = false;
    }
  }

  function showView(view) {
    list.classList.toggle('list', view === 'list');
    viewButtons.forEach(button => button.setAttribute('aria-pressed', String(button.dataset.view === view)));
  }

  search.addEventListener('input', renderCourses);
  sort.addEventListener('change', renderCourses);
  retry.addEventListener('click', loadCourses);
  document.addEventListener('knowledge-island-language-change', renderCourses);
  viewButtons.forEach(button => button.addEventListener('click', () => showView(button.dataset.view)));
  document.addEventListener('click', event => { if (!account.contains(event.target)) account.open = false; });
  account.addEventListener('keydown', event => {
    if (event.key === 'Escape' && account.open) { account.open = false; account.querySelector('summary').focus(); }
  });

  fetch('/api/profile?summary=true', {cache: 'no-store'}).then(async response => {
    if (!response.ok) return;
    const profile = await response.json();
    document.querySelector('#course-name').textContent = profile.display_name;
    document.querySelector('#course-identity').hidden = false;
    document.querySelector('#course-signin').hidden = true;
    const initial = document.querySelector('#course-initial');
    initial.textContent = Array.from(profile.display_name)[0]?.toUpperCase() || 'A';
    if (profile.avatar) {
      const image = document.querySelector('#course-avatar');
      image.src = profile.avatar;
      image.hidden = false;
      initial.hidden = true;
    }
  }).catch(() => {});

  document.querySelector('#course-signout').addEventListener('click', async event => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const response = await fetch('/api/auth/logout', {method: 'POST'});
      if (!response.ok) throw new Error();
      sessionStorage.removeItem('course-kb-user');
      location.replace('/login');
    } catch {
      const error = document.querySelector('#account-error');
      error.textContent = chinese() ? '退出登录失败，请重试。' : 'Could not sign out. Try again.';
      error.hidden = false;
      button.disabled = false;
    }
  });

  loadCourses();
})();
