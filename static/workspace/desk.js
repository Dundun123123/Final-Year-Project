/* Workspace PDF navigation, zoom and citation jumps. */
let workspaceData = [],
  workspaceFileId = "",
  workspacePage = 0,
  workspaceScale = 1;
document
  .querySelector(".chatcard")
  .insertAdjacentHTML(
    "afterbegin",
    '<div id="workspacePdf" class="workspace-pdf"><div class="workspace-pdf-head"><div><b>课件阅读区</b><br><span id="workspacePdfName">从右侧选择一份已导入课件</span></div><div class="workspace-pdf-tools"><button onclick="zoomWorkspace(-.15)">－</button><button onclick="zoomWorkspace(.15)">＋</button><button onclick="flipWorkspace(-1)">‹</button><button onclick="flipWorkspace(1)">›</button><button type="button" id="workspaceNoteModeButton" aria-pressed="false" onclick="toggleNoteMode()">标注与语音笔记</button></div></div><div id="workspacePdfCanvas" class="workspace-pdf-canvas"><div class="workspace-pdf-empty">PDF 会显示在这里</div></div></div>',
  );
async function renderWorkspaceFiles() {
  const list = document.querySelector(".rightcol");
  const markup = `<section class="workspace-notes" id="workspaceNotes" aria-label="我的课件笔记"><header><div><h3>我的课件笔记</h3><p>当前页笔记 · 编辑 · 删除</p></div><span id="workspaceNoteCount">0</span></header><div id="workspaceNotesList" class="workspace-notes-list"><p class="workspace-notes-empty">选择课件后查看笔记</p></div><p class="workspace-notes-help">点击“标注与语音笔记”，在 PDF 正文上划选文字即可添加。</p></section><div class="pdf-overview"><h3>已导入的 PDF</h3><p>${files.length} 份课件 · 点击切换阅读</p>${files.length ? files.map((f) => `<button class="overview-file ${f.file_id === workspaceFileId ? "active" : ""}" onclick="loadWorkspacePdf('${f.file_id}')"><b>▧　${escapeHtml(f.file_name)}</b><span>${escapeHtml(f.subject)}</span><small>${f.chunk_count} 个知识片段</small></button>`).join("") : '<div class="overview-empty">暂未导入课件<br><br>点击右上角上传 PDF</div>'}</div>`;
  const overview = document.querySelector("#workspace .pdf-overview");
  if (overview) {
    const template = document.createElement("template");
    template.innerHTML = markup;
    overview.replaceChildren(...template.content.querySelector(".pdf-overview").childNodes);
  } else {
    list.innerHTML = markup;
  }
  window.mountWorkspacePanels?.();
  if (files.length && !workspaceFileId) loadWorkspacePdf(files[0].file_id);
}
let workspaceLoadVersion = 0;
async function loadWorkspacePdf(fileId, targetPage) {
  const loadVersion = ++workspaceLoadVersion;
  const canvas = $("#workspacePdfCanvas");
  workspaceFileId = fileId;
  workspaceData = [];
  workspacePage = 0;
  const notesList = $("#workspaceNotesList");
  if (notesList) {
    notesList.innerHTML = '<p class="workspace-notes-empty">正在读取笔记…</p>';
    $("#workspaceNoteCount").textContent = "—";
  }
  workspaceScale = 1;
  $("#workspacePdfName").textContent = "正在加载";
  canvas.innerHTML = '<div class="workspace-pdf-empty">正在加载原始 PDF…</div>';
  try {
    const pages = await api(`/api/files/${encodeURIComponent(fileId)}/pages`);
    if (loadVersion !== workspaceLoadVersion) return false;
    const pageIndex =
      targetPage === undefined
        ? 0
        : pages.findIndex((p) => Number(p.page) === targetPage);
    if (pageIndex < 0 || !pages.length) throw new Error("找不到指定的课件页");
    workspaceData = pages;
    workspacePage = pageIndex;
    canvas.scrollTop = 0;
    canvas.scrollLeft = 0;
    renderWorkspacePdf();
    renderWorkspaceFiles();
    refreshWorkspaceNotes();
    return true;
  } catch (error) {
    if (loadVersion !== workspaceLoadVersion) return false;
    $("#workspacePdfName").textContent = "课件加载失败";
    canvas.innerHTML = `<div class="workspace-pdf-empty">${escapeHtml(error.message)}</div>`;
    return false;
  }
}

async function openCitation(fileId, page) {
  if (!fileId || !Number.isInteger(page) || page < 1) {
    toast("该证据缺少课件页信息，请重新提问");
    return;
  }
  const opened = await loadWorkspacePdf(fileId, page);
  if (opened || workspaceFileId === fileId) {
    window.expandWorkspaceReader?.();
    document
      .querySelector(".workspace-pdf")
      .scrollIntoView({ behavior: "smooth", block: "start" });
  }
}

function renderWorkspacePdf() {
  const data = workspaceData[workspacePage],
    canvas = $("#workspacePdfCanvas");
  if (!data) return;
  window.classroomPageChanged?.(workspaceFileId, data.page);
  const words = JSON.parse(data.words_json || "[]"),
    overlay = words
      .map(
        (w) =>
          `<span style="left:${(w.x0 / data.width) * 100}%;top:${(w.y0 / data.height) * 100}%;width:${((w.x1 - w.x0) / data.width) * 100}%;--word-height:${((w.y1 - w.y0) / data.height) * 100}cqh">${escapeHtml(w.text)}</span>`,
      )
      .join(""),
    file = files.find((f) => f.file_id === workspaceFileId);
  $("#workspacePdfName").textContent =
    `${file ? file.subject + " · " + file.file_name : "课件"} · 第 ${data.page} / ${workspaceData.length} 页 · ${Math.round(workspaceScale * 100)}%`;
  canvas.innerHTML = `<article class="pdf-stage" data-file-id="${workspaceFileId}" data-page="${data.page}" data-page-width="${data.width}" data-page-height="${data.height}" style="aspect-ratio:${data.width}/${data.height};transform:none;zoom:${workspaceScale}"><img src="/api/files/${workspaceFileId}/render?page=${data.page}&v=${Date.now()}" alt="原始 PDF 第 ${data.page} 页"><div class="pdf-text-layer">${overlay}</div></article>`;
}
function flipWorkspace(step) {
  const next = workspacePage + step;
  if (next >= 0 && next < workspaceData.length) {
    workspacePage = next;
    renderWorkspacePdf();
    markWorkspaceNotePage();
  }
}
function zoomWorkspace(amount) {
  workspaceScale = Math.max(0.5, workspaceScale + amount);
  renderWorkspacePdf();
}
