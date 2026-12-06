/* Dedicated PDF reader. */
document
  .querySelector("nav")
  .insertAdjacentHTML(
    "beforeend",
    '<button class="nav" data-page="reader">▤　课件阅读器</button><button class="nav" data-page="settings">⚙　模型设置</button>',
  );
document
  .querySelector("main")
  .insertAdjacentHTML(
    "beforeend",
    `<section id="reader" class="page"><div class="reader-intro"><div><h2>课件阅读器</h2><p>划选任意文字，即可在原位置获得模型翻译。</p></div><select id="readerFile" class="reader-select"></select></div><div class="reader-shell"><aside class="reader-tools"><label>阅读模式</label><button>✦ 智能划词翻译</button><button onclick="openTranslate()">⌁ 手动翻译</button></aside><div id="readerPages" class="reader-pages"><div class="empty">请先从上方选择已上传课件。</div></div><aside class="reader-guide"><label>使用提示</label><p><b>01</b>　选择一份已解析的 PDF 课件</p><p><b>02</b>　在正文中拖动选择术语或句子</p><p><b>03</b>　浮窗会显示 DeepSeek 的译文</p></aside></div></section><section id="settings" class="page"><h2>模型设置</h2><p class="sub">选择当前用于问答、划词翻译与截图理解的模型。</p><div class="setting-grid"><article class="setting-card"><h3>DeepSeek 模型</h3><p>模型密钥仅存于本机配置。使用模型时，提问和相关课件片段会发送至 DeepSeek 生成结果。</p><select id="modelSelect"></select><button class="primary" onclick="saveSettings()">保存模型</button><span class="setting-status" id="settingStatus"></span></article></div></section>`,
  );
document.querySelector('[data-page="reader"]').onclick = () => {
  openPage("reader", "课件阅读器", "课件阅读器");
  renderReaderPicker();
};
document.querySelector('[data-page="settings"]').onclick = () => {
  openPage("settings", "模型设置", "模型设置");
  loadSettings();
};
document.querySelector(".topactions .round").onclick = () =>
  document.querySelector('[data-page="settings"]').click();
async function renderReaderPicker() {
  const picker = $("#readerFile");
  picker.innerHTML = files.length
    ? '<option value="">选择已上传课件</option>' +
      files
        .map(
          (f) =>
            `<option value="${f.file_id}">${escapeHtml(f.subject)} · ${escapeHtml(f.file_name)}</option>`,
        )
        .join("")
    : "<option>暂无已上传课件</option>";
  if (readerFileId) picker.value = readerFileId;
  picker.onchange = () => loadReader(picker.value);
}
let readerData = [],
  readerFileId = "",
  readerPage = 0;
function markdownForPage(text) {
  return escapeHtml(text)
    .replace(
      /(^|\n)(第.{0,20}[章节]|[一二三四五六七八九十]+、[^\n]+)/g,
      "$1## $2",
    )
    .replace(/\n/g, "\n\n");
}
let readerLoadVersion = 0;
async function loadReader(fileId) {
  if (!fileId) return;
  const version = ++readerLoadVersion;
  readerFileId = fileId;
  readerData = [];
  readerPage = 0;
  const box = $("#readerPages");
  box.innerHTML = '<div class="empty">正在载入原始 PDF…</div>';
  try {
    const pages = await api(`/api/files/${fileId}/pages`);
    if (version !== readerLoadVersion) return;
    readerData = pages;
    renderPdfPage();
  } catch (e) {
    if (version === readerLoadVersion)
      box.innerHTML = `<div class="empty">${escapeHtml(e.message)}<br><br>这是早期导入的课件时，请重新上传一次以生成阅读索引。</div>`;
  }
}
function flipPdf(offset) {
  const next = readerPage + offset;
  if (next < 0 || next >= readerData.length) return;
  readerPage = next;
  renderPdfPage();
}
function renderPdfPage() {
  const data = readerData[readerPage],
    box = $("#readerPages");
  if (!data) return;
  window.classroomPageChanged?.(readerFileId, data.page, "reader");
  const words = JSON.parse(data.words_json || "[]"),
    overlay = words
      .map(
        (w) =>
          `<span style="left:${(w.x0 / data.width) * 100}%;top:${(w.y0 / data.height) * 100}%;width:${((w.x1 - w.x0) / data.width) * 100}%;--word-height:${((w.y1 - w.y0) / data.height) * 100}cqh">${escapeHtml(w.text)}</span>`,
      )
      .join(""),
    notes = (data.notes || [])
      .map(
        (n) =>
          `\n\n---\n\n### 我的笔记\n> 原文：${n.selected_text}\n\n${n.note_content}`,
      )
      .join("");
  box.innerHTML = `<div class="pdf-toolbar"><button onclick="flipPdf(-1)" ${readerPage === 0 ? "disabled" : ""}>← 上一页</button><span>第 ${data.page} / ${readerData.length} 页</span><button onclick="flipPdf(1)" ${readerPage === readerData.length - 1 ? "disabled" : ""}>下一页 →</button></div><article class="pdf-stage" data-file-id="${readerFileId}" data-page="${data.page}" data-page-width="${data.width}" data-page-height="${data.height}" style="aspect-ratio:${data.width}/${data.height}"><img src="/api/files/${readerFileId}/render?page=${data.page}&v=${Date.now()}" alt="原始 PDF 第 ${data.page} 页"><div class="pdf-text-layer">${overlay}</div></article>`;
  document.querySelector(".reader-guide").innerHTML =
    `<label>MARKDOWN 对照 · 第 ${data.page} 页</label><pre>${markdownForPage(data.content + notes)}</pre>`;
}
