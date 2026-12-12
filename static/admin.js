(() => {
  const select = id => document.getElementById(id);
  const status = select('admin-status');
  const search = select('admin-search');
  const rows = select('admin-books');
  const visibility = select('admin-visibility');
  const accountSearch = select('admin-account-search');
  const views = [...document.querySelectorAll('[data-view]')];
  let books = [];
  let accounts = [];
  const dialog = select('admin-group-dialog');
  const groupStatus = select('admin-group-status');
  const groupForm = select('admin-add-group');
  const groupChoice = select('admin-group-choice');
  let targetAccount;
  let groupTrigger;

  function bookStatus(book) {
    return book.withdrawn ? 'withdrawn' : book.hidden ? 'hidden' : 'visible';
  }

  function dateLabel(value) {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '—' : date.toLocaleDateString('en', {
      year: 'numeric', month: 'short', day: 'numeric'
    });
  }

  async function request(path, options) {
    const response = await fetch('/api/admin' + path, {cache:'no-store', ...options});
    if (!response.ok) {
      if (response.status === 401) select('admin-login').hidden = false;
      if ([401,403].includes(response.status)) select('admin-dashboard').hidden = true;
      throw new Error((await response.json()).detail || 'Request failed.');
    }
    return response.json();
  }

  function element(tag, text) {
    const node = document.createElement(tag);
    node.textContent = text;
    return node;
  }

  function renderBooks() {
    const query = search.value.trim().toLowerCase();
    const matching = books.filter(book =>
      (!visibility.value || bookStatus(book) === visibility.value) &&
      [book.title, book.username, book.subject].some(value => (value || '').toLowerCase().includes(query)));
    select('admin-book-count').textContent = `${matching.length} of ${books.length}`;
    rows.replaceChildren(...matching.map(book => {
      const row = document.createElement('tr');
      const publication = element('td', book.title);
      if (book.created_at) {
        const date = element('small', dateLabel(book.created_at));
        date.className = 'admin-title-date';
        publication.append(date);
      }
      row.append(publication);
      for (const value of [book.username, book.subject, book.pages]) {
        row.append(element('td', value));
      }
      const state = document.createElement('td');
      const badge = element('span', book.withdrawn ? 'Withdrawn' : book.hidden ? 'Hidden' : 'Visible');
      badge.className = 'status-tag';
      badge.dataset.status = bookStatus(book);
      state.append(badge);
      row.append(state);
      const action = document.createElement('td');
      if (!book.withdrawn) {
        const button = element('button', book.hidden ? 'Restore' : 'Hide');
        button.type = 'button';
        button.onclick = async () => {
          if (!confirm(book.hidden ? 'Restore this publication?' : 'Hide this publication from the community?')) return;
          button.disabled = true;
          try {
            await request('/books/' + encodeURIComponent(book.book_id) + '/moderation', {
              method:'PUT', headers:{'Content-Type':'application/json'},
              body:JSON.stringify({hidden:!book.hidden})
            });
            await refresh();
            status.textContent = book.hidden ? 'Publication restored.' : 'Publication hidden.';
          } catch (error) {
            status.textContent = error.message;
          } finally {
            button.disabled = false;
          }
        };
        action.append(button);
      }
      row.append(action);
      return row;
    }));
    if (!matching.length) {
      const row = document.createElement('tr');
      const cell = element('td', 'No matching publications.');
      cell.colSpan = 6;
      row.append(cell);
      rows.append(row);
    }
  }

  function renderAccounts() {
    const query = accountSearch.value.trim().toLowerCase();
    const matching = accounts.filter(account =>
      [account.display_name, account.username].some(value => value.toLowerCase().includes(query)));
    select('admin-account-count').textContent = `${matching.length} of ${accounts.length}`;
    const list = select('admin-account-list');
    list.replaceChildren(...matching.map(account => {
      const row = document.createElement('tr');
      for (const value of [account.display_name, account.username,
        dateLabel(account.created_at), account.groups, account.balance]) {
        row.append(element('td', value));
      }
      const action = document.createElement('td');
      const button = element('button', 'Manage groups');
      button.type = 'button';
      button.onclick = () => openGroups(account, button);
      action.append(button);
      row.append(action);
      return row;
    }));
    if (!matching.length) {
      const row = document.createElement('tr');
      const cell = element('td', 'No matching accounts.');
      cell.colSpan = 6;
      row.append(cell);
      list.append(row);
    }
  }

  function groupsPath(account) {
    return '/accounts/' + encodeURIComponent(account.user_id) + '/groups';
  }

  async function loadGroups(account) {
    const data = await request(groupsPath(account));
    if (targetAccount !== account) return;
    const current = data.groups.filter(group => group.role);
    const options = data.groups.filter(group => !group.role);
    select('admin-current-groups').replaceChildren(...(current.length ? current.map(group => {
      const item = document.createElement('li');
      const copy = document.createElement('div');
      copy.append(element('strong', group.name));
      copy.append(element('small', group.course + ' · ' + (group.role === 'admin' ? 'Group administrator' : 'Member')));
      item.append(copy);
      if (group.role !== 'admin') {
        const remove = element('button', 'Remove');
        remove.type = 'button';
        remove.onclick = () => {
          if (confirm(`Remove ${account.username} from ${group.name}?`)) {
            updateGroup(account, group.group_id, false, remove);
          }
        };
        item.append(remove);
      }
      return item;
    }) : [element('li', 'This account has not joined any groups.')]));
    groupChoice.replaceChildren(...options.map(group => {
      const option = element('option', group.name + ' · ' + group.course);
      option.value = group.group_id;
      return option;
    }));
    groupForm.hidden = !options.length;
    groupStatus.textContent = data.groups.length ? '' : 'There are no course groups yet.';
  }

  async function openGroups(account, trigger) {
    targetAccount = account;
    groupTrigger = trigger;
    select('admin-group-title').textContent = 'Groups for ' + account.username;
    select('admin-current-groups').replaceChildren();
    groupForm.hidden = true;
    groupStatus.textContent = 'Loading groups…';
    dialog.showModal();
    try {
      await loadGroups(account);
    } catch (error) {
      if (targetAccount === account) groupStatus.textContent = error.message;
    }
  }

  async function updateGroup(account, groupId, joined, button) {
    button.disabled = true;
    groupStatus.textContent = '';
    try {
      await request(groupsPath(account) + '/' + encodeURIComponent(groupId), {
        method:'PUT', headers:{'Content-Type':'application/json'},
        body:JSON.stringify({joined})
      });
      await refresh();
      await loadGroups(account);
      if (targetAccount === account) groupStatus.textContent = joined ? 'Member added.' : 'Member removed.';
    } catch (error) {
      if (targetAccount === account) groupStatus.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  }

  groupForm.addEventListener('submit', event => {
    event.preventDefault();
    if (targetAccount && groupChoice.value) updateGroup(targetAccount, groupChoice.value, true, event.submitter);
  });
  dialog.addEventListener('close', () => {
    targetAccount = undefined;
    if (groupTrigger?.isConnected) groupTrigger.focus();
    else accountSearch.focus();
  });

  async function refresh() {
    const data = await request('/dashboard');
    books = data.books;
    accounts = data.accounts;
    const metrics = {users:'Accounts',groups:'Course groups',publications:'Publications',credits:'Total credit balance'};
    select('admin-metrics').replaceChildren(...Object.entries(metrics).map(([key,label]) => {
      const item = document.createElement('div');
      item.append(element('dt', label), element('dd', data.counts[key]));
      return item;
    }));
    select('admin-actions').replaceChildren(...(data.actions.length ? data.actions.map(action => {
      const item = document.createElement('li');
      const activity = action.action === 'add' ? `Added ${action.member} to `
        : action.action === 'remove' ? `Removed ${action.member} from `
        : action.action === 'hide' ? 'Hidden: ' : 'Restored: ';
      item.append(element('strong', activity + action.title));
      item.append(element('small', action.username + ' · ' + new Date(action.created_at).toLocaleString('en')));
      return item;
    }) : [element('li', 'No moderation actions yet.')]));
    renderBooks();
    renderAccounts();
    select('admin-dashboard').hidden = false;
  }

  search.addEventListener('input', renderBooks);
  visibility.addEventListener('change', renderBooks);
  accountSearch.addEventListener('input', renderAccounts);
  for (const view of views) view.addEventListener('click', () => {
    for (const button of views) button.setAttribute('aria-pressed', String(button === view));
    for (const panel of document.querySelectorAll('[data-admin-panel]')) {
      panel.hidden = panel.dataset.adminPanel !== view.dataset.view;
    }
  });
  refresh().then(() => { status.textContent = ''; }).catch(error => { status.textContent = error.message; });
})();
