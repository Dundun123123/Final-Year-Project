/* Course navigation follows the language used by the reading workspace. */
(() => {
  const button = document.querySelector('#course-language-toggle');
  const text = {
    zh: {
      nav: '我的课程', groups: '笔记社区', title: '我的课程', import: '导入 PDF',
      search: '搜索课程或 PDF', placeholder: '课程名称或文件名', sort: '排序方式',
      recent: '最近导入', name: '课程名称', grid: '网格', list: '列表',
      profile: '查看个人资料', signout: '退出登录', signin: '登录', retry: '重试',
      account: '账号菜单', switch: 'Switch to English',
    },
    en: {
      nav: 'Courses', groups: 'Note community', title: 'My courses', import: 'Import PDF',
      search: 'Search courses or PDFs', placeholder: 'Course name or file name', sort: 'Sort by',
      recent: 'Recently added', name: 'Course name', grid: 'Grid', list: 'List',
      profile: 'View profile', signout: 'Sign out', signin: 'Sign in', retry: 'Try again',
      account: 'Account menu', switch: '切换到中文',
    },
  };
  const set = (selector, value) => { const element = document.querySelector(selector); if (element) element.textContent = value; };
  const language = () => localStorage.getItem('knowledge-island-language') === 'en' ? 'en' : 'zh';

  function render() {
    const lang = language();
    const words = text[lang];
    set('.course-top nav a[href="/courses"]', words.nav);
    set('.course-top nav a[href="/community"]', words.groups);
    set('.course-heading h1', words.title);
    set('.import-button', words.import);
    document.querySelector('.course-search').firstChild.nodeValue = words.search + ' ';
    document.querySelector('.course-tools label:not(.course-search)').firstChild.nodeValue = words.sort + ' ';
    const search = document.querySelector('#course-search');
    const sort = document.querySelector('#course-sort');
    if (search) search.placeholder = words.placeholder;
    if (sort) { sort.options[0].text = words.recent; sort.options[1].text = words.name; }
    set('[data-view="grid"]', words.grid);
    set('[data-view="list"]', words.list);
    set('#course-identity a', words.profile);
    set('#course-signout', words.signout);
    set('#course-signin', words.signin);
    set('#courses-retry', words.retry);
    document.querySelector('#course-account summary').setAttribute('aria-label', words.account);
    button.textContent = lang === 'zh' ? 'EN' : '中文';
    button.setAttribute('aria-label', words.switch);
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
    document.title = lang === 'zh' ? '我的课程 · 知屿' : 'Courses | Knowledge Island';
    document.dispatchEvent(new CustomEvent('knowledge-island-language-change'));
  }
  button.addEventListener('click', () => {
    localStorage.setItem('knowledge-island-language', language() === 'zh' ? 'en' : 'zh');
    render();
  });
  render();
})();
