(() => {
  const translations = [
    ['笔记社区', 'Note community'],
    ['群组与积分管理', 'Manage groups & credits'],
    ['发布我的笔记', 'Publish my notes'],
    ['查看社区笔记', 'Explore community notes'],
    ['社区笔记解锁', 'Community note unlocked'],
    ['我的公开笔记', 'My public notes'],
    ['可阅读笔记', 'Available notes'],
    ['学习工作台', 'Learning workspace'],
    ['我的知识库', 'My knowledge base'],
    ['我的课程', 'My courses'],
    ['课程群组', 'Course groups'],
    ['个人资料', 'My profile'],
    ['返回工作台', 'Back to workspace'],
    ['学习的每一步，都属于你。', 'Every step of learning is yours.'],
    ['我的学习足迹', 'My learning activity'],
    ['保存的笔记', 'Saved notes'],
    ['贡献的 PDF 页', 'PDF pages contributed'],
    ['加入的课程群', 'Course groups joined'],
    ['近期分享', 'Recent shares'],
    ['知识库进度', 'Knowledge base progress'],
    ['继续学习', 'Keep learning'],
    ['我的课件', 'My course files'],
    ['已导入课件', 'Imported PDFs'],
    ['学习科目', 'Subjects'],
    ['可检索片段', 'Searchable chunks'],
    ['首次阅读完成', 'First reads complete'],
    ['本地学习账号', 'Local learning account'],
    ['每一页课件，都可以成为自己的知识。', 'Every page can become part of your knowledge.'],
    ['正在读取本地课件…', 'Loading local course files…'],
    ['已导入的 PDF 与整理后的知识片段保存在这台电脑。', 'Imported PDFs and organized knowledge stay on this computer.'],
    ['从课程原文出发，阅读、记录和提问。', 'Read, record, and ask questions from the original course material.'],
    ['打开学习工作台', 'Open learning workspace'],
    ['还没有课件。回到工作台上传第一份 PDF。', 'No course files yet. Upload your first PDF in the workspace.'],
    ['份课件已完成首次整理', 'course files have completed their first read'],
    ['个可检索片段', 'searchable chunks'],
    ['未分类', 'Uncategorized'],
    ['无法读取课件', 'Could not load course files'],
    ['我的群组', 'My groups'],
    ['管理群组', 'Manage groups'],
    ['学习动态', 'Learning activity'],
    ['最近分享的笔记', 'Recently shared notes'],
    ['积分', 'Credits'],
    ['可用积分', 'credits available'],
    ['积分记录', 'Credit history'],
    ['暂无积分记录。', 'No credit activity yet.'],
    ['账号', 'Account'],
    ['编辑资料', 'Edit profile'],
    ['显示名称', 'Display name'],
    ['头像', 'Profile photo'],
    ['移除当前头像', 'Remove current photo'],
    ['保存修改', 'Save changes'],
    ['取消', 'Cancel'],
    ['选填', 'Optional'],
    ['简介', 'Bio'],
    ['退出登录', 'Sign out'],
    ['个人资料仅对你的账号可见。', 'Your profile is private to your account.'],
    ['前往学习工作台', 'Go to learning workspace'],
    ['登录后查看个人资料', 'Sign in to view your profile'],
    ['这里展示你的账号、积分和课程群组。', 'Your profile contains your account, credits, and course groups.'],
    ['登录', 'Sign in'],
    ['正在加载个人资料…', 'Loading profile…'],
    ['重试', 'Try again'],
    ['你还没有加入课程群组。', 'You haven’t joined any course groups yet.'],
    ['你还没有在群组中分享笔记。', 'You haven’t shared any notes in your current groups.'],
    ['条笔记已保存', 'notes saved'],
    ['页 PDF 已计入', 'PDF pages credited'],
    ['下次奖励：', 'Next reward:'],
    ['加入于', 'Joined'],
    ['页', 'pages'],
    ['次点赞', 'likes'],
    ['PDF 上传奖励', 'PDF upload reward'],
    ['获赞奖励', 'Like reward'],
    ['解锁笔记', 'Note unlocked'],
    ['发布笔记', 'Note published'],
    ['获得点赞', 'Like received'],
    ['体验积分', 'Demo credits'],
    ['无法读取个人资料，请刷新后重试。', 'Could not load your profile. Refresh to try again.'],
    ['个人资料已保存。', 'Profile saved.'],
    ['群组分享与积分', 'Group Share & Credits'],
    ['请登录后查看群组和积分。', 'Sign in to view groups and credits.'],
    ['请检查填写内容后重试。', 'Check the fields and try again.'],
    ['返回工作台', 'Back to workspace'],
    ['登录后继续', 'Sign in to continue'],
    ['使用本地账号查看课程群组和积分。', 'Use your local account to view course groups and credits.'],
    ['你的群组', 'Your groups'],
    ['创建群组', 'Create group'],
    ['群组名称', 'Group name'],
    ['学校', 'University'],
    ['专业', 'Major'],
    ['课程', 'Course'],
    ['用邀请链接加入', 'Join with invite link'],
    ['邀请链接或代码', 'Invite link or code'],
    ['加入群组', 'Join group'],
    ['积分余额', 'Credit balance'],
    ['领取 10 体验积分', 'Claim 10 starter credits'],
    ['体验积分已领取', 'Starter credits claimed'],
    ['暂无课程群组', 'No course groups yet'],
    ['创建群组，与同学分享笔记和 PDF。', 'Create a group to share notes and PDFs with classmates.'],
    ['群组资料', 'Group materials'],
    ['分享的笔记', 'Shared notes'],
    ['材料', 'Materials'],
    ['搜索', 'Search'],
    ['设置', 'Settings'],
    ['提问 DeepSeek', 'Ask DeepSeek'],
    ['搜索群组资料', 'Search group sources'],
    ['搜索或提问', 'Search or ask a question'],
    ['发布笔记', 'Publish note'],
    ['从工作台笔记中选择并发布', 'Choose and publish a workspace note'],
    ['这里只能发布你在学习工作台的 PDF 上保存过的笔记。想修改内容，请先到 ', 'Only notes saved on a PDF in your workspace can be shared. To edit one, use the '],
    [' 的右侧笔记栏编辑，再发布新版本。', ' notes panel first, then publish a new version.'],
    ['我记录的笔记', 'My recorded notes'],
    ['还没有可分享的笔记。请先在学习工作台的 PDF 上添加笔记。', 'No notes to share yet. Add a note to a PDF in your workspace first.'],
    ['我的笔记', 'My notes'],
    ['解锁价格（0 为免费）', 'Price in credits (0 is free)'],
    ['还没有分享的笔记。', 'No notes have been shared yet.'],
    ['请先在 PDF 阅读器中保存笔记，然后再发布到群组。', 'Save a note in the PDF reader while signed in to publish it here.'],
    ['上传 PDF', 'Upload PDF'],
    ['选择 PDF', 'Choose PDF'],
    ['群组设置', 'Group settings'],
    ['保存修改', 'Save changes'],
    ['邀请同学', 'Invite classmates'],
    ['创建新链接将替换旧邀请。', 'Create a new link to replace the previous invitation.'],
    ['创建邀请链接', 'Create invite link'],
    ['复制链接', 'Copy link'],
    ['成员', 'Members'],
    ['本地用户名', 'Local username'],
    ['添加成员', 'Add member'],
    ['移除成员', 'Remove member'],
    ['打开笔记', 'Open note'],
    ['解锁需', 'Unlock for'],
    ['点赞', 'Like'],
    ['撤回', 'Withdraw'],
    ['免费阅读', 'Free to read'],
    ['已解锁', 'Unlocked'],
    ['未解锁', 'Locked'],
    ['可用', 'available'],
    ['积分', 'credits'],
    ['积分记录', 'Credit history'],
    ['分享页数', 'Shared pages'],
    ['收到点赞', 'Likes received'],
    ['已加入课程群组。', 'You joined the course group.'],
    ['群组已创建。', 'Group created.'],
    ['笔记已发布到群组。', 'Note published to the group.'],
    ['笔记已解锁，积分仅扣除一次。', 'Note unlocked. Your credits were charged once.']
  ];
  const originals = new WeakMap();
  let language = localStorage.getItem('knowledge-island-language') || 'zh';
  const skip = '#profile-name, #profile-bio, #profile-username, #profile-groups, #profile-shares, #profile-files, .snapshot-text, .group-heading h2, .group-heading p, .course-switch span, .course-switch small, .group-row strong, .group-row a';

  function translateNode(node) {
    if (!node.nodeValue.trim() || node.parentElement?.closest(skip)) return;
    const original = originals.get(node) ?? node.nodeValue;
    if (!originals.has(node)) originals.set(node, original);
    let result = original;
    const pairs = [...translations].sort((a, b) => (language === 'zh' ? b[1].length - a[1].length : b[0].length - a[0].length));
    for (const [zh, en] of pairs) result = result.split(language === 'zh' ? en : zh).join(language === 'zh' ? zh : en);
    if (node.nodeValue !== result) node.nodeValue = result;
  }
  function translate(root) {
    if (root.nodeType === Node.TEXT_NODE) return translateNode(root);
    if (root.nodeType !== Node.ELEMENT_NODE) return;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) translateNode(walker.currentNode);
  }
  function render() {
    translate(document.body);
    document.documentElement.lang = language === 'zh' ? 'zh-CN' : 'en';
    document.title = document.body.classList.contains('island-groups')
      ? (language === 'zh' ? '群组分享与积分 · 知屿' : 'Group Share & Credits | Knowledge Island')
      : (language === 'zh' ? '个人资料 · 知屿' : 'My profile | Knowledge Island');
    document.querySelector('[data-lang-toggle]').textContent = language === 'zh' ? 'EN' : '中文';
  }
  document.querySelector('[data-lang-toggle]').addEventListener('click', () => {
    language = language === 'zh' ? 'en' : 'zh';
    localStorage.setItem('knowledge-island-language', language);
    render();
  });
  render();
  new MutationObserver(records => {
    for (const record of records) for (const node of record.addedNodes) translate(node);
  }).observe(document.body, {subtree: true, childList: true});
})();
