/* PDF selection and personal annotation editor. */
let noteMode = false,
  pendingNote = null;
document
  .querySelector(".reader-tools")
  .insertAdjacentHTML(
    "beforeend",
    '<button id="noteModeButton" onclick="toggleNoteMode()">✎ PDF 标注笔记</button>',
  );
function toggleNoteMode() {
  noteMode = !noteMode;
  document
    .querySelectorAll("#noteModeButton, #workspaceNoteModeButton")
    .forEach((button) => {
      button.classList.toggle("note-mode", noteMode);
      button.setAttribute("aria-pressed", String(noteMode));
    });
  toast(
    noteMode
      ? "已进入标注模式：划选 PDF 文字，即可导入录音或实时听写"
      : "已退出标注模式",
  );
}
function closeNote() {
  const pop = document.querySelector(".note-popover");
  pop?.closeAudio?.();
  pop?.remove();
  pendingNote = null;
}
document.addEventListener(
  "mouseup",
  (event) => {
    if (!noteMode) return;
    const sel = window.getSelection(),
      text = sel?.toString().trim(),
      anchor =
        sel?.anchorNode?.nodeType === 1
          ? sel.anchorNode
          : sel?.anchorNode?.parentElement;
    if (!text || text.length < 2 || !anchor?.closest(".pdf-text-layer")) return;
    event.stopImmediatePropagation();
    const range = sel.getRangeAt(0),
      rect = range.getBoundingClientRect(),
      stageElement = anchor.closest(".pdf-stage"),
      stage = stageElement?.getBoundingClientRect();
    const fileId = stageElement?.dataset.fileId,
      page = Number(stageElement?.dataset.page),
      pageWidth = Number(stageElement?.dataset.pageWidth),
      pageHeight = Number(stageElement?.dataset.pageHeight);
    if (
      !stage ||
      !stage.width ||
      !stage.height ||
      !fileId ||
      !Number.isFinite(page) ||
      !Number.isFinite(pageWidth) ||
      !Number.isFinite(pageHeight)
    )
      return toast("当前页面尚未准备好标注，请重新打开课件后再试");
    closeNote();
    pendingNote = {
      file_id: fileId,
      page,
      selected_text: text,
      x0: Math.max(0, ((rect.left - stage.left) / stage.width) * pageWidth),
      y0: Math.max(0, ((rect.top - stage.top) / stage.height) * pageHeight),
      x1: Math.min(
        pageWidth,
        ((rect.right - stage.left) / stage.width) * pageWidth,
      ),
      y1: Math.min(
        pageHeight,
        ((rect.bottom - stage.top) / stage.height) * pageHeight,
      ),
    };
    const pop = document.createElement("div");
    pop.className = "note-popover";
    pop.style.left =
      Math.min(window.innerWidth - 345, Math.max(14, rect.left)) + "px";
    pop.style.top = Math.min(window.innerHeight - 180, rect.bottom + 10) + "px";
    pop.innerHTML = `<small>在第 ${page} 页添加笔记</small><textarea id="noteContent" placeholder="写下你的理解、疑问或重点…"></textarea><div class="note-actions"><button class="cancel-note" onclick="closeNote()">取消</button><button class="save-note" onclick="savePendingNote()">保存笔记</button></div>`;
    document.body.appendChild(pop);
    setupNoteAudio(pop);
  },
  true,
);
async function savePendingNote() {
  const content = $("#noteContent")?.value.trim();
  if (!pendingNote || !content) {
    toast("请先写下笔记内容");
    return;
  }
  const coordinates = ["x0", "y0", "x1", "y1"];
  if (
    !pendingNote.file_id ||
    coordinates.some((key) => !Number.isFinite(pendingNote[key]))
  ) {
    toast("未能识别标注位置，请重新划选 PDF 正文后再保存");
    return;
  }
  const button = document.querySelector(".save-note");
  const fileId = pendingNote.file_id;
  button.textContent = "保存中…";
  button.disabled = true;
  try {
    const result = await api("/api/notes", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...pendingNote, note_content: content }),
    });
    closeNote();
    toast(result.message || "笔记已同步保存");
    if (readerFileId === fileId) {
      readerData = await api(`/api/files/${fileId}/pages`);
      renderPdfPage();
    }
    if (workspaceFileId === fileId) {
      workspaceData = await api(`/api/files/${fileId}/pages`);
      renderWorkspacePdf();
      refreshWorkspaceNotes();
    }
  } catch (e) {
    toast(e?.message || "笔记保存失败，请重试");
    button.textContent = "保存笔记";
    button.disabled = false;
  }
}
