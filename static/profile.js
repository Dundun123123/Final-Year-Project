(() => {
  const trigger = document.querySelector('#profile-trigger');
  const page = document.querySelector('#profile-page');

  async function fetchProfile(summary = false) {
    const response = await fetch(summary ? '/api/profile?summary=true' : '/api/profile', {cache: 'no-store'});
    if (response.status === 401) return null;
    if (!response.ok) throw new Error('Could not load your profile. Refresh to try again.');
    return response.json();
  }

  if (trigger) {
    fetchProfile(true).then(profile => {
      if (!profile) return;
      renderAvatar(trigger.querySelector('img'), trigger.querySelector('strong'), profile);
      trigger.querySelector('.profile-trigger-name').textContent = profile.display_name;
    }).catch(() => {});
  }
  function renderAvatar(image, initial, profile) {
    initial.textContent = Array.from(profile.display_name)[0]?.toUpperCase() || '?';
    initial.hidden = Boolean(profile.avatar);
    image.hidden = !profile.avatar;
    if (profile.avatar) image.src = profile.avatar;
    else image.removeAttribute('src');
  }

  if (!page) return;

  const content = page.querySelector('#profile-content');
  const status = page.querySelector('#profile-status');
  const names = page.querySelector('#profile-name-form');
  const helpButton = page.querySelector('#credit-help-button');
  const help = page.querySelector('#credit-help');
  const edit = page.querySelector('#profile-edit');
  const photo = page.querySelector('#profile-avatar-input');
  const photoNote = page.querySelector('#profile-avatar-note');
  const removePhoto = page.querySelector('#profile-avatar-remove');
  const retry = page.querySelector('#profile-retry');
  const editStatus = page.querySelector('#profile-edit-status');
  const savedStatus = page.querySelector('#profile-save-status');
  let helpPinned = false;
  let identity;
  let avatarChange;

  function dateLabel(value) {
    const date = new Date(value);
    return value && !Number.isNaN(date.getTime())
      ? date.toLocaleDateString('en', {year: 'numeric', month: 'short', day: 'numeric'}) : '';
  }

  function renderIdentity(profile) {
    identity = profile;
    page.querySelector('#profile-name').textContent = profile.display_name;
    page.querySelector('#profile-bio').textContent = profile.bio || '';
    page.querySelector('#profile-bio').hidden = !profile.bio;
    renderAvatar(page.querySelector('#profile-avatar'), page.querySelector('#profile-initial'), profile);
  }

  function showEditor(open) {
    names.hidden = !open;
    edit.setAttribute('aria-expanded', String(open));
    if (!open) {
      edit.focus();
      return;
    }
    names.elements.display_name.value = identity.display_name;
    names.elements.bio.value = identity.bio || '';
    photo.value = '';
    removePhoto.hidden = !identity.avatar;
    photoNote.textContent = '';
    editStatus.textContent = '';
    savedStatus.textContent = '';
    avatarChange = undefined;
    names.elements.display_name.focus();
  }

  edit.addEventListener('click', () => showEditor(names.hidden));
  page.querySelector('#profile-cancel').addEventListener('click', () => showEditor(false));
  removePhoto.addEventListener('click', () => {
    avatarChange = null;
    photo.value = '';
    photoNote.textContent = 'Your photo will be removed when you save.';
  });

  async function avatarFromFile(file) {
    if (file.size > 5 * 1024 * 1024) throw new Error('Choose an image smaller than 5 MB.');
    const bitmap = await createImageBitmap(file);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 160;
      const size = Math.min(bitmap.width, bitmap.height);
      canvas.getContext('2d').drawImage(
        bitmap, (bitmap.width - size) / 2, (bitmap.height - size) / 2, size, size, 0, 0, 160, 160
      );
      return canvas.toDataURL('image/png');
    } finally {
      bitmap.close();
    }
  }

  function setHelp(open) {
    help.hidden = !open;
    helpButton.setAttribute('aria-expanded', String(open));
  }

  helpButton.addEventListener('mouseenter', () => setHelp(true));
  helpButton.addEventListener('mouseleave', () => { if (!helpPinned && document.activeElement !== helpButton) setHelp(false); });
  helpButton.addEventListener('focus', () => setHelp(true));
  helpButton.addEventListener('blur', () => { if (!helpPinned) setHelp(false); });
  helpButton.addEventListener('click', () => {
    helpPinned = !helpPinned;
    setHelp(helpPinned);
  });
  helpButton.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || help.hidden) return;
    event.preventDefault();
    helpPinned = false;
    setHelp(false);
  });

  function render(profile) {
    renderIdentity(profile);
    const joined = dateLabel(profile.created_at);
    page.querySelector('#profile-joined').textContent = joined ? ` · Joined ${joined}` : '';
    page.querySelector('#profile-username').textContent = profile.username;
    const {balance, uploaded_pages, shared_pages, downloaded_pages, received_likes, ledger, rules} = profile.credits;
    page.querySelector('#profile-credit-balance').textContent = balance;
    page.querySelector('#credit-upload-rule').textContent =
      `Earn ${rules.upload_reward} credits for every ${rules.pages_per_reward} PDF pages you upload.`;
    page.querySelector('#credit-like-rule').textContent =
      `Earn ${rules.like_reward} credits for every ${rules.likes_per_reward} likes from other members across PDFs and notes.`;
    page.querySelector('#credit-download-rule').textContent =
      `Earn ${rules.download_page_reward} credits for every ${rules.download_pages_per_reward} note pages downloaded from others.`;
    page.querySelector('#profile-credit-progress').textContent =
      `Next reward: ${uploaded_pages % rules.pages_per_reward}/${rules.pages_per_reward} uploaded pages · ` +
      `${shared_pages % rules.shared_pages_per_reward}/${rules.shared_pages_per_reward} shared pages · ${downloaded_pages % rules.download_pages_per_reward}/${rules.download_pages_per_reward} downloaded pages · ` +
      `${received_likes % rules.likes_per_reward}/${rules.likes_per_reward} likes`;
    const credits = page.querySelector('#profile-ledger');
    const activityNames = {
      pdf_pages: 'PDF upload reward', shared_pages: 'Shared-page reward', downloaded_pages: 'Download reward',
      received_likes: 'Like reward', unlock: 'Note unlocked',
      publish: 'Note published', like: 'Like received', demo_order: 'Demo credits', community_unlock: 'Community note unlocked'
    };
    credits.replaceChildren(...ledger.map(entry => {
      const item = document.createElement('li');
      item.textContent = `${activityNames[entry.activity] || entry.activity} · ${entry.amount > 0 ? '+' : ''}${entry.amount}`;
      const date = dateLabel(entry.created_at);
      if (date) {
        const time = document.createElement('small');
        time.textContent = date;
        item.append(time);
      }
      return item;
    }));
    page.querySelector('#profile-ledger-empty').hidden = ledger.length > 0;

    const groups = page.querySelector('#profile-groups');
    groups.replaceChildren(...profile.groups.map(group => {
      const item = document.createElement('li');
      const link = document.createElement('a');
      link.classList.add("link-button");
      link.href = '/groups?group=' + encodeURIComponent(group.group_id);
      link.textContent = group.name;
      const description = document.createElement('small');
      description.textContent = `${group.course} · ${group.role === 'admin' ? 'Administrator' : 'Member'}`;
      item.append(link, description);
      return item;
    }));
    page.querySelector('#profile-no-groups').hidden = profile.groups.length > 0;
    const notes = profile.notes_saved ?? 0;
    page.querySelector('#profile-stat-notes').textContent = notes;
    page.querySelector('#profile-stat-pages').textContent = uploaded_pages;
    page.querySelector('#profile-stat-groups').textContent = profile.groups.length;
    page.querySelector('#profile-activity-summary').textContent = `${notes} notes saved · ${uploaded_pages} PDF pages credited`;
    const sharedNotes = profile.recent_shared_notes || [];
    page.querySelector('#profile-stat-shares').textContent = sharedNotes.length;
    page.querySelector('#profile-no-shares').hidden = sharedNotes.length > 0;
    page.querySelector('#profile-shares').replaceChildren(...sharedNotes.map(note => {
      const item = document.createElement('li');
      const link = document.createElement('a');
      link.classList.add("link-button");
      link.href = '/groups?group=' + encodeURIComponent(note.group_id);
      link.textContent = `${note.file_name} · Page ${note.page}`;
      const metadata = document.createElement('small');
      metadata.textContent = [note.group_name, dateLabel(note.created_at)].filter(Boolean).join(' · ');
      item.append(link, metadata);
      return item;
    }));
    page.querySelector("#profile-admin-link").hidden = !profile.site_admin;
    content.hidden = false;
  }

  async function loadProfile() {
    retry.hidden = true;
    status.textContent = 'Loading profile…';
    try {
      const profile = await fetchProfile();
      status.textContent = '';
      if (profile) render(profile);
      else page.querySelector('#profile-sign-in').hidden = false;
    } catch (error) {
      status.textContent = error.message;
      retry.hidden = false;
    }
  }

  retry.addEventListener('click', loadProfile);
  loadProfile();

  names.addEventListener('submit', async event => {
    event.preventDefault();
    const button = names.querySelector('button.profile-save');
    button.disabled = true;
    editStatus.textContent = '';
    try {
      const selected = photo.files[0];
      const avatar = selected ? await avatarFromFile(selected) : avatarChange;
      const response = await fetch('/api/profile', {
        method: 'PUT',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          display_name: names.elements.display_name.value,
          bio: names.elements.bio.value,
          avatar
        })
      });
      const update = await response.json();
      if (!response.ok) throw new Error(typeof update.detail === 'string' ? update.detail : 'Could not save your profile.');
      renderIdentity({...identity, ...update});
      showEditor(false);
      savedStatus.textContent = 'Profile saved.';
    } catch (error) {
      editStatus.textContent = error.message || 'Could not read the selected image.';
    } finally {
      button.disabled = false;
    }
  });

  const signOut = page.querySelector('#profile-sign-out');
  signOut.addEventListener('click', async () => {
    signOut.disabled = true;
    try {
      const response = await fetch('/api/auth/logout', {method: 'POST'});
      if (!response.ok) throw new Error('Could not sign out. Try again.');
      sessionStorage.removeItem('course-kb-user');
      location.replace('/login?next=profile');
    } catch {
      page.querySelector('#profile-account-status').textContent = 'Could not sign out. Try again.';
      signOut.disabled = false;
    }
  });
})();
