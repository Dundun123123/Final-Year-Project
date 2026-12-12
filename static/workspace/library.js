/* Import and course library. */
function showUpload() {
  const subjects = [
    ...new Set(files.map((file) => file.subject).filter(Boolean)),
  ];
  const options = subjects
    .map(
      (subject) =>
        `<option value="${escapeHtml(subject)}">${escapeHtml(subject)}</option>`,
    )
    .join("");
  openModal(
    "上传 PDF 课件",
    `<form id="uploadForm"><section class="upload-step"><div class="upload-step-title"><span>01</span><div><b>选择已创建的科目</b><small>按科目归档课件</small></div></div><select class="field" id="subjectSelect" name="subject" required><option value="" selected disabled>请选择科目 / 课程代码</option>${options}<option value="__new__">＋ 创建新科目</option></select><input class="field" id="newSubject" placeholder="输入新科目名称或课程代码，例如 CST435W" hidden></section><section class="upload-step"><div class="upload-step-title"><span>02</span><div><b>上传 PDF 课件</b><small>仅支持可读取文字的 PDF；扫描件可后续启用 OCR</small></div></div><div class="uploadbox">选择一份 PDF 课件<br><input type="file" name="file" accept="application/pdf" required><br><small>支持文本型 PDF</small></div></section><button class="primary">开始建立知识库</button></form>`,
  );
  $("#subjectSelect").onchange = (e) => {
    const custom = $("#newSubject");
    custom.hidden = e.target.value !== "__new__";
    custom.required = e.target.value === "__new__";
    if (!custom.hidden) custom.focus();
  };
  $("#uploadForm").onsubmit = upload;
}
async function upload(e) {
  e.preventDefault();
  const form = e.target,
    submit = form.querySelector('button[type="submit"],button.primary'),
    originalLabel = submit?.textContent,
    data = new FormData(form);
  if (data.get("subject") === "__new__") {
    const custom = $("#newSubject")?.value.trim();
    if (!custom) {
      toast("请输入新科目名称或课程代码");
      return;
    }
    data.set("subject", custom);
  }
  form.classList.add("loading");
  if (submit) submit.textContent = "正在首次阅读并生成 first_markdown…";
  try {
    let r = await api("/api/upload", { method: "POST", body: data });
    closeModal();
    toast(
      `完成：${r.chunks} 个知识片段，${r.entities} 个术语；${r.first_markdown_status || "first_markdown 已生成"}`,
    );
    await loadFiles();
    await renderWorkspaceFiles();
    await refreshWorkspaceNotes();
  } catch (x) {
    toast(x.message);
  } finally {
    form.classList.remove("loading");
    if (submit) submit.textContent = originalLabel;
  }
}
async function loadFiles() {
  files = await api("/api/files");
  const previousScope = $("#scope").value;
  let subjects = [...new Set(files.map((f) => f.subject))];
  $("#scope").innerHTML =
    '<option value="global">✦ 总控 Agent · 全部科目</option>' +
    subjects
      .map(
        (s) =>
          `<option value="${escapeHtml(s)}">◌ ${escapeHtml(s)} · 科目 Agent</option>`,
      )
      .join("");
  if ([...$("#scope").options].some((option) => option.value === previousScope))
    $("#scope").value = previousScope;
  const grouped = files.reduce((all, file) => {
    (all[file.subject] ??= []).push(file);
    return all;
  }, {});
  $("#libraryList").innerHTML = files.length
    ? Object.entries(grouped)
        .map(
          ([subject, courseFiles]) =>
            `<section class="kb-subject"><header class="kb-subject-head"><div><span class="kb-subject-mark">科</span><div><h3>${escapeHtml(subject)}</h3><p>${courseFiles.length} 份课件 · ${courseFiles.reduce((total, file) => total + file.chunk_count, 0)} 个检索片段</p></div></div><span class="kb-subject-type">课程空间</span></header><div class="kb-documents">${courseFiles.map((file) => `<article class="kb-document"><div class="kb-document-top"><div><span class="kb-file-mark">PDF</span><b>${escapeHtml(file.file_name)}</b><small>${new Date(file.upload_time).toLocaleDateString()} · 第一次导入</small></div><div class="kb-document-actions"><button onclick="loadWorkspacePdf('${file.file_id}');openPage('workspace','学习工作台','学习工作台')">阅读</button><a class="link-button" href="/api/files/${file.file_id}/pdf" target="_blank">原始 PDF</a></div></div></article>`).join("")}</div></section>`,
        )
        .join("")
    : '<div class="empty">还没有课件。上传第一份 PDF，建立你的课程知识库。</div>';
}
