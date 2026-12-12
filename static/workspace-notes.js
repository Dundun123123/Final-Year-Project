/* The reading desk keeps the learner's own notes beside the source PDF. */
let workspaceNoteItems = [];
let workspaceNotesVersion = 0;
let workspaceNotesFile = null;

async function refreshWorkspaceNotes() {
  const fileId = workspaceFileId;
  const list = document.querySelector("#workspaceNotesList");
  if (!list || !fileId) return;
  const version = ++workspaceNotesVersion;
  workspaceNotesFile = null;
  document.querySelector("#workspaceNoteCount").textContent = "—";
  list.innerHTML = '<p class="workspace-notes-empty">正在读取笔记…</p>';
  try {
    const notes = await api(`/api/notes?file_id=${encodeURIComponent(fileId)}`);
    if (version !== workspaceNotesVersion || fileId !== workspaceFileId) return;
    workspaceNoteItems = notes;
    workspaceNotesFile = fileId;
    markWorkspaceNotePage();
  } catch (error) {
    if (version !== workspaceNotesVersion || fileId !== workspaceFileId) return;
    document.querySelector("#workspaceNoteCount").textContent = "—";
    list.innerHTML = `<p class="workspace-notes-empty">请先<a class="link-button" href="/login?next=app">登录</a>，再查看和管理自己的笔记。</p>`;
  }
}

function markWorkspaceNotePage() {
  const page = workspaceData[workspacePage]?.page;
  const list = document.querySelector("#workspaceNotesList");
  const count = document.querySelector("#workspaceNoteCount");
  if (!list || !count) return;
  if (workspaceNotesFile !== workspaceFileId || page == null) return;
  const notes = workspaceNoteItems.filter(
    (note) => Number(note.page) === Number(page),
  );
  count.textContent = notes.length;
  list.innerHTML = notes.length
    ? notes
        .map(
          (note) => `
      <article class="workspace-note on-page" data-note-id="${escapeHtml(note.note_id)}" data-note-page="${note.page}">
        <div class="workspace-note-top"><button type="button" class="workspace-note-page" data-jump-note="${note.page}">第 ${note.page} 页 ↗</button><small>${escapeHtml(note.created_at?.slice(0, 10) || "")}</small></div>
        <p class="workspace-note-source">${escapeHtml(note.selected_text || "PDF 标注")}</p>
        <p class="workspace-note-body">${escapeHtml(note.note_content)}</p>
        <div class="workspace-note-actions"><button type="button" data-edit-note="${escapeHtml(note.note_id)}">编辑</button><button type="button" data-delete-note="${escapeHtml(note.note_id)}">删除</button></div>
      </article>`,
        )
        .join("")
    : '<p class="workspace-notes-empty">当前页还没有笔记。开启标注，在 PDF 正文上划选文字开始记录。</p>';
}

document.addEventListener("click", async (event) => {
  const jump = event.target.closest("[data-jump-note]");
  if (jump) {
    const index = workspaceData.findIndex(
      (page) => Number(page.page) === Number(jump.dataset.jumpNote),
    );
    if (index >= 0) {
      workspacePage = index;
      renderWorkspacePdf();
      markWorkspaceNotePage();
      document.querySelector("#workspacePdfCanvas").scrollTop = 0;
    }
    return;
  }
  const edit = event.target.closest("[data-edit-note]");
  if (edit) {
    const note = workspaceNoteItems.find(
      (item) => item.note_id === edit.dataset.editNote,
    );
    const card = edit.closest(".workspace-note");
    if (!note || !card) return;
    card.querySelector(".workspace-note-body").outerHTML =
      `<textarea class="workspace-note-editor" aria-label="编辑第 ${note.page} 页笔记">${escapeHtml(note.note_content)}</textarea>`;
    card.querySelector(".workspace-note-actions").innerHTML =
      `<button type="button" class="workspace-note-save" data-save-note="${escapeHtml(note.note_id)}">保存修改</button><button type="button" data-cancel-note>取消</button>`;
    card.querySelector("textarea").focus();
    return;
  }
  const cancel = event.target.closest("[data-cancel-note]");
  if (cancel) {
    refreshWorkspaceNotes();
    return;
  }
  const save = event.target.closest("[data-save-note]");
  if (save) {
    const content = save
      .closest(".workspace-note")
      .querySelector("textarea")
      .value.trim();
    if (!content) return toast("笔记内容不能为空");
    save.disabled = true;
    try {
      await api(`/api/notes/${encodeURIComponent(save.dataset.saveNote)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ note_content: content }),
      });
      await refreshNoteViews();
      toast("笔记已更新，检索内容和个人学习档案已同步");
    } catch (error) {
      save.disabled = false;
      toast(error.message || "保存修改失败");
    }
    return;
  }
  const remove = event.target.closest("[data-delete-note]");
  if (
    remove &&
    confirm("删除这条个人笔记？已发布到群组的历史版本不会被删除。")
  ) {
    remove.disabled = true;
    try {
      await api(`/api/notes/${encodeURIComponent(remove.dataset.deleteNote)}`, {
        method: "DELETE",
      });
      await refreshNoteViews();
      toast("笔记已删除，检索内容和个人学习档案已同步");
    } catch (error) {
      remove.disabled = false;
      toast(error.message || "删除笔记失败");
    }
  }
});

async function refreshNoteViews() {
  const fileId = workspaceFileId;
  workspaceData = await api(`/api/files/${encodeURIComponent(fileId)}/pages`);
  renderWorkspacePdf();
  await refreshWorkspaceNotes();
  if (readerFileId === fileId) {
    readerData = workspaceData;
    renderPdfPage();
  }
}
