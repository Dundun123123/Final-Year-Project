const select = selector => document.querySelector(selector);
const statusLine = select('#group-status');
const detail = select('#group-detail');
const emptyGroup = select('#group-empty');
const createPanel = select('#create-panel');
const labels = {publish: 'Published note', like: 'Received a like', unlock: 'Unlocked note', demo_order: 'Starter credits', pdf_pages: 'PDF upload reward', shared_pages: 'Shared-page reward', downloaded_pages: 'Download reward', received_likes: 'Like reward'};
let selectedGroup = new URLSearchParams(location.search).get('group');
const pendingInvite = new URLSearchParams(location.search).get('invite');
let demoOrderId = null;
let detailVersion = 0;
let activePanel = "notes";

function escapeText(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
}

function inviteToken(value) {
  const trimmed = value.trim();
  try {
    return new URL(trimmed).searchParams.get('invite') || trimmed;
  } catch {
    return trimmed;
  }
}

function status(message, error = false) {
  statusLine.hidden = !message;
  statusLine.textContent = message;
  statusLine.classList.toggle('error', error);
}

async function request(path, method = 'GET', data) {
  const options = {method, cache: 'no-store'};
  if (data instanceof FormData) options.body = data;
  else if (data !== undefined) {
    options.headers = {'Content-Type': 'application/json'};
    options.body = JSON.stringify(data);
  }
  const response = await fetch('/api' + path, options);
  if (response.status === 401) {
    select('#group-login').hidden = false;
    select('#group-dashboard').hidden = true;
    throw new Error('Sign in to view groups and credits.');
  }
  const result = await response.json();
  if (!response.ok) throw new Error(typeof result.detail === 'string' ? result.detail : 'Check the fields and try again.');
  return result;
}

function setPending(button, operation) {
  if (button?.disabled) return;
  if (button) button.disabled = true;
  status('');
  return Promise.resolve().then(operation).catch(error => status(error.message, true))
    .finally(() => { if (button) button.disabled = false; });
}

async function refreshCredits() {
  const credits = await request('/credits');
  select('#credit-balance').textContent = credits.balance;
  select('#credit-rules').textContent =
    `Earn ${credits.rules.upload_reward} credits per ${credits.rules.pages_per_reward} uploaded PDF pages, ` +
    `${credits.rules.shared_page_reward} per ${credits.rules.shared_pages_per_reward} distinct pages shared as notes, ${credits.rules.download_page_reward} per ${credits.rules.download_pages_per_reward} note pages downloaded, ` +
    `and ${credits.rules.like_reward} per ${credits.rules.likes_per_reward} likes.`;
  select('#credit-progress').textContent =
    `Shared pages: ${credits.shared_pages} · Likes received: ${credits.received_likes}`;
  select('#demo-order').disabled = !credits.demo_available;
  select('#demo-order').textContent = credits.demo_available ? 'Claim 10 starter credits' : 'Starter credits claimed';
  select('#credit-ledger').innerHTML = credits.ledger.length ? credits.ledger.map(entry =>
    `<li><span>${escapeText(labels[entry.activity] || entry.activity)}</span>
      <time datetime="${escapeText(entry.created_at)}">${escapeText(new Date(entry.created_at).toLocaleString('en'))}</time>
      <strong>${entry.amount > 0 ? '+' : ''}${entry.amount}</strong></li>`
  ).join('') : '<li>No credit activity yet.</li>';
}

async function refreshGroups() {
  const groups = await request('/groups');
  const list = select('#group-list');
  list.replaceChildren();
  list.hidden = groups.length === 0;
  emptyGroup.hidden = groups.length > 0;
  for (const group of groups) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.groupId = group.group_id;
    button.className = 'course-switch';
    button.innerHTML = `<span>${escapeText(group.name)}</span><small>${escapeText([group.university, group.major, group.course].filter(Boolean).join(' · '))}</small>`;
    button.onclick = () => setPending(button, () => showGroup(group.group_id));
    list.append(button);
  }
  if (groups.some(group => group.group_id === selectedGroup)) {
    await showGroup(selectedGroup);
  } else if (groups.length) {
    await showGroup(groups[0].group_id);
  } else {
    selectedGroup = null;
    detail.hidden = true;
  }
}

function snapshotRow(snapshot) {
  const id = escapeText(snapshot.snapshot_id);
  return `<article class="group-row" data-snapshot-id="${id}">
    <strong>${escapeText(snapshot.file_name)} · Page ${snapshot.page}</strong>
    <p>${escapeText(snapshot.author)} · ${escapeText(snapshot.course)} · Version ${snapshot.version} · ${snapshot.likes} ${snapshot.likes === 1 ? 'like' : 'likes'}</p>
    <p class="snapshot-price">${snapshot.price ? `${snapshot.price} credits · ${snapshot.accessible ? 'Unlocked' : 'Locked'}` : 'Free to read'}</p>
    <div class="row-actions">
      ${snapshot.accessible
        ? `<button type="button" data-open="${id}">Open note</button>`
        : `<button type="button" data-unlock="${id}" data-price="${snapshot.price}">Unlock for ${snapshot.price} credits</button>`}
      ${snapshot.accessible && !snapshot.owned && !snapshot.liked
        ? `<button type="button" data-like="${id}">Like</button>` : ''}
      ${snapshot.owned ? `<button type="button" data-withdraw="${id}">Withdraw</button>` : ''}
    </div>
    <div class="snapshot-text" hidden></div>
  </article>`;
}

function materialUrl(groupId, sourceId) {
  return `/api/groups/${encodeURIComponent(groupId)}/materials/${encodeURIComponent(sourceId)}`;
}

function materialRow(groupId, material, admin) {
  const id = escapeText(material.source_id);
  return `<article class="group-row">
    <a class="link-button" href="${materialUrl(groupId, material.source_id)}" target="_blank" rel="noopener">${escapeText(material.file_name)}</a>
    · Version ${material.version}
    · ${material.likes ?? 0} ${material.likes === 1 ? 'like' : 'likes'}
    ${material.can_like && !material.liked
      ? `<button type="button" data-like-material="${id}">Like PDF</button>` : ''}
    ${admin ? `<form class="inline-form" data-material data-replaces="${id}">
      <label>Replacement PDF <input type="file" name="file" accept=".pdf" required></label><button>Upload new version</button>
      <button type="button" data-remove-material="${id}">Withdraw PDF</button>
    </form>` : ''}
  </article>`;
}

async function showGroup(groupId) {
  const version = ++detailVersion;
  if (selectedGroup !== groupId) activePanel = 'notes';
  selectedGroup = groupId;
  detail.hidden = true;
  const [group, notes] = await Promise.all([
    request('/groups/' + encodeURIComponent(groupId)), request('/groups/own/notes')
  ]);
  if (version !== detailVersion) return;
  for (const button of select('#group-list').children) {
    button.setAttribute('aria-current', String(button.dataset.groupId === groupId));
  }
  const admin = group.role === 'admin';
  const panels = [['notes', 'Shared notes'], ['materials', 'Materials'], ['search', 'Search']];
  if (admin) panels.push(['settings', 'Settings']);
  detail.innerHTML = `
    <header class="group-heading">
      <p>${escapeText([group.university, group.major, group.course].filter(Boolean).join(' · '))}</p>
      <h2>${escapeText(group.name)}</h2>
    </header>
    <div class="group-tabs" role="group" aria-label="Group views">
      ${panels.map(([id, label]) =>
        `<button type="button" class="group-tab" data-panel-tab="${id}" aria-controls="group-panel-${id}">${label}</button>`
      ).join('')}
    </div>
    <section class="group-pane" id="group-panel-search" data-group-panel="search" hidden>
      <h3>Search group sources</h3>
      <form class="inline-form" data-search>
        <label class="search-label">Search or ask a question <input name="question" maxlength="1000" required></label>
        <button class="primary" name="action" value="search">Search</button>
        <button name="action" value="ask">Ask DeepSeek</button>
      </form>
      <small>Asking DeepSeek sends relevant excerpts from this group to the model.</small>
      <div data-evidence class="snapshot-text" aria-live="polite"></div>
    </section>
    <section class="group-pane" id="group-panel-notes" data-group-panel="notes" hidden>
      <h3>Shared notes</h3>
      <p class="quiet">这里只能发布你在学习工作台的 PDF 上保存过的笔记。想修改内容，请先到 <a class="link-button" href="/app">学习工作台</a> 的右侧笔记栏编辑，再发布新版本。</p>
      ${notes.length ? `<details><summary>从工作台笔记中选择并发布</summary><form class="inline-form" data-publish>
        <label>我记录的笔记 <select name="note_id" required>${notes.map(note =>
          `<option value="${escapeText(note.note_id)}">${escapeText(note.file_name)} · Page ${note.page} · ${escapeText(note.note_content.slice(0, 42))}</option>`
        ).join('')}</select></label>
        <label>Price in credits (0 is free) <input name="price" type="number" value="0" min="0" max="20" required></label>
        <button class="primary">Publish note</button>
      </form></details>` : ''}
      ${group.snapshots.map(snapshotRow).join('') || '<p class="quiet">No notes have been shared yet.</p>'}
      ${notes.length ? '' : '<p class="quiet">还没有可分享的笔记。请先在学习工作台的 PDF 上添加笔记。</p>'}
    </section>
    <section class="group-pane" id="group-panel-materials" data-group-panel="materials" hidden>
      <h3>Group materials</h3>
      ${admin ? '<form class="inline-form" data-material><label>Choose PDF <input type="file" name="file" accept=".pdf" required></label><button class="primary">Upload PDF</button></form>' : ''}
      ${group.materials.map(material => materialRow(groupId, material, admin)).join('') || '<p>No PDFs have been uploaded yet.</p>'}
    </section>
    ${admin ? `<section class="group-pane" id="group-panel-settings" data-group-panel="settings" hidden>
      <h3>Group settings</h3>
      <form class="inline-form" data-settings>
        <label>Group name <input name="name" value="${escapeText(group.name)}" maxlength="80" required></label>
        <label>University <input name="university" value="${escapeText(group.university)}" maxlength="120" required></label>
        <label>Major <input name="major" value="${escapeText(group.major)}" maxlength="120" required></label>
        <label>Course <input name="course" value="${escapeText(group.course)}" maxlength="80" required></label>
        <button>Save changes</button>
      </form>
      <h3>Invite classmates</h3>
      <p class="quiet">Create a new link to replace the previous invitation.</p>
      <button type="button" data-invite>Create invite link</button>
      <div class="invite-result" hidden><input type="text" readonly aria-label="Group invite link"><button type="button" data-copy-invite>Copy link</button></div>
      <h3>Members</h3>
      <form class="inline-form" data-member>
        <label>Local username <input name="username" required minlength="2" maxlength="120"></label>
        <button>Add member</button>
      </form>
      ${group.members.map(member => `<div class="group-row row-actions">
        <span>${escapeText(member.username)}${member.role === 'admin' ? ' · Administrator' : ''}</span>
        ${member.role === 'member' ? `<button type="button" data-remove-member="${escapeText(member.user_id)}">Remove member</button>` : ''}
      </div>`).join('')}
    </section>` : ''}`;
  showPanel(panels.some(([id]) => id === activePanel) ? activePanel : 'notes');
  detail.hidden = false;
}

function showPanel(panel) {
  activePanel = panel;
  for (const tab of detail.querySelectorAll('[data-panel-tab]')) {
    tab.setAttribute('aria-pressed', String(tab.dataset.panelTab === panel));
  }
  for (const section of detail.querySelectorAll('[data-group-panel]')) {
    section.hidden = section.dataset.groupPanel !== panel;
  }
}

async function openSnapshot(id, container) {
  const note = await request('/snapshots/' + encodeURIComponent(id));
  container.hidden = false;
  container.textContent = note.selected_text
    ? `Excerpt: ${note.selected_text}\n\nNote: ${note.note_content}` : note.note_content;
}

select('#start-create').onclick = () => {
  createPanel.open = true;
  createPanel.querySelector('input').focus();
};

select('#create-group').onsubmit = event => {
  event.preventDefault();
  setPending(event.submitter, async () => {
    const result = await request('/groups', 'POST', Object.fromEntries(new FormData(event.target)));
    event.target.reset();
    createPanel.open = false;
    activePanel = 'notes';
    selectedGroup = result.group_id;
    await refreshGroups();
    status('Group created.');
  });
};

select('#join-group').onsubmit = event => {
  event.preventDefault();
  setPending(event.submitter, async () => {
    const token = inviteToken(event.target.elements.invite.value);
    const result = await request('/groups/join', 'POST', {token});
    selectedGroup = result.group_id;
    event.target.reset();
    select('#join-panel').open = false;
    history.replaceState(null, '', '/groups?group=' + encodeURIComponent(selectedGroup));
    await refreshGroups();
    status('You joined the course group.');
  });
};

select('#demo-order').onclick = event => {
  if (!confirm('Claim 10 one-time starter credits? No payment is required.')) return;
  setPending(event.currentTarget, async () => {
    demoOrderId ||= crypto.randomUUID();
    const result = await request('/credits/demo-orders', 'POST', {order_id: demoOrderId});
    demoOrderId = null;
    await refreshCredits();
    status(result.granted ? '10 starter credits added.' : 'Starter credits were already claimed.');
  });
};

detail.addEventListener('submit', event => {
  event.preventDefault();
  const form = event.target;
  const groupId = selectedGroup;
  const groupPath = '/groups/' + encodeURIComponent(groupId);
  const data = Object.fromEntries(new FormData(form));
  setPending(event.submitter, async () => {
    if (form.matches('[data-search]')) {
      const action = event.submitter?.value === 'ask' ? 'ask' : 'search';
      const result = await request(`${groupPath}/${action}`, 'POST', {question: data.question});
      if (!form.isConnected) return;
      const target = detail.querySelector('[data-evidence]');
      target.replaceChildren();
      if (result.answer) {
        const answer = document.createElement('p');
        answer.textContent = result.answer;
        target.append(answer);
      }
      if (!result.evidence.length && !result.answer) target.textContent = 'No matching sources are available to you in this group.';
      for (const evidence of result.evidence) {
        const row = document.createElement('div');
        row.className = 'group-row';
        const text = document.createElement('p');
        text.textContent = `Page ${evidence.page} · ${evidence.snippet}`;
        row.append(text);
        if (evidence.kind === 'snapshot') {
          const button = document.createElement('button');
          button.textContent = 'Open cited note';
          button.dataset.open = evidence.source_id;
          row.append(button);
          const content = document.createElement('div');
          content.className = 'snapshot-text';
          content.hidden = true;
          row.append(content);
        } else {
          const link = document.createElement('a');
          link.classList.add("link-button");
          link.href = materialUrl(groupId, evidence.source_id) + '#page=' + evidence.page;
          link.target = '_blank';
          link.rel = 'noopener';
          link.textContent = 'Open cited PDF page';
          row.append(link);
        }
        target.append(row);
      }
      return;
    }

    if (form.matches('[data-publish]')) {
      await request('/notes/' + encodeURIComponent(data.note_id) + '/snapshots', 'POST',
        {group_id: groupId, price: Number(data.price)});
      await refreshCredits();
      status('Note published to the group.');
    } else if (form.matches('[data-settings]')) {
      await request(groupPath, 'PUT', data);
      await refreshGroups();
      return;
    } else if (form.matches('[data-member]')) {
      await request(groupPath + '/members', 'POST', data);
    } else if (form.matches('[data-material]')) {
      const query = form.dataset.replaces ? '?replaces=' + encodeURIComponent(form.dataset.replaces) : '';
      await request(groupPath + '/materials' + query, 'POST', new FormData(form));
    }
    if (selectedGroup === groupId) await showGroup(groupId);
  });
});

detail.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  const data = button.dataset;
  if (data.panelTab) {
    showPanel(data.panelTab);
    return;
  }
  if ('invite' in data) {
    setPending(button, async () => {
      const result = await request('/groups/' + encodeURIComponent(selectedGroup) + '/invite', 'POST');
      const row = detail.querySelector('.invite-result');
      row.querySelector('input').value = location.origin + '/groups?invite=' + encodeURIComponent(result.token);
      row.hidden = false;
      status('Invite link created. Share it with classmates in this course.');
    });
    return;
  }
  if ('copyInvite' in data) {
    const link = detail.querySelector('.invite-result input').value;
    setPending(button, async () => {
      await navigator.clipboard.writeText(link);
      status('Invite link copied.');
    });
    return;
  }
  const groupId = selectedGroup;
  const groupPath = '/groups/' + encodeURIComponent(groupId);
  if (data.unlock) {
    const balance = Number(select('#credit-balance').textContent);
    const price = Number(data.price);
    if (!confirm(`Unlock this note for ${price} credits? Your balance will be ${balance - price}.`)) return;
  }
  if ((data.withdraw || data.removeMaterial || data.removeMember) && !confirm('Confirm this action?')) return;
  if (!(data.open || data.unlock || data.like || data.likeMaterial || data.withdraw || data.removeMaterial || data.removeMember)) return;

  setPending(button, async () => {
    if (data.open) {
      await openSnapshot(data.open, button.closest('.group-row').querySelector('.snapshot-text'));
      return;
    }
    const snapshotPath = '/snapshots/' + encodeURIComponent(data.unlock || data.like || data.withdraw);
    if (data.unlock) await request(snapshotPath + '/unlock', 'POST');
    if (data.like) await request(snapshotPath + '/like', 'POST');
    if (data.likeMaterial) await request(groupPath + '/materials/' + encodeURIComponent(data.likeMaterial) + '/like', 'POST');
    if (data.withdraw) await request(snapshotPath, 'DELETE');
    if (data.removeMaterial) await request(groupPath + '/materials/' + encodeURIComponent(data.removeMaterial), 'DELETE');
    if (data.removeMember) await request(groupPath + '/members/' + encodeURIComponent(data.removeMember), 'DELETE');
    await refreshCredits();
    if (selectedGroup === groupId) {
      await showGroup(groupId);
      if (data.unlock) {
        const row = [...detail.querySelectorAll('[data-snapshot-id]')]
          .find(item => item.dataset.snapshotId === data.unlock);
        if (row) await openSnapshot(data.unlock, row.querySelector('.snapshot-text'));
        status('Note unlocked. Your credits were charged once.');
      }
    }
  });
});

if (pendingInvite) {
  select('#join-panel').open = true;
  select('#join-group').elements.invite.value = location.href;
  select('#group-sign-in-link').href =
    '/login?next=groups&invite=' + encodeURIComponent(pendingInvite);
}

setPending(null, async () => {
  await refreshCredits();
  select('#group-dashboard').hidden = false;
  await refreshGroups();
});
