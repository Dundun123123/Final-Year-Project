/* Chat, translation, screenshots and model settings. */
function openTranslate() {
  openModal(
    "划词翻译",
    `<p>输入一段中英文，体验本地缓存译注。</p><textarea id="translateText" class="field" rows="4" placeholder="例如：machine learning"></textarea><button class="primary" onclick="translate()">翻译</button><p id="translateResult"></p>`,
  );
}
function openShot() {
  openModal(
    "截图提问",
    `<form id="shotForm"><label>截图图片</label><input class="field" type="file" name="image" accept="image/*" required><label>你的问题</label><input class="field" name="question" placeholder="请解释这道题的解题思路"><button class="primary">提交图片</button></form><p id="shotResult"></p>`,
  );
  $("#shotForm").onsubmit = shot;
}
function askExample(x) {
  $("#question").value = x;
  $("#chatForm").requestSubmit();
}
$("#chatForm").onsubmit = async (e) => {
  e.preventDefault();
  let q = $("#question").value.trim();
  if (!q) return;
  let scope = $("#scope").value;
  addMsg(q, "me");
  $("#question").value = "";
  try {
    let r = await api(scope === "global" ? "/api/chat/global" : "/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        question: q,
        subject: scope === "global" ? null : scope,
      }),
    });
    addMsg(r.answer, "bot", r.citations);
  } catch (x) {
    toast(x.message);
  }
};
function addMsg(text, kind, cites = []) {
  let el = document.createElement("div");
  el.className = "message " + kind;
  el.innerHTML =
    `<div>${escapeHtml(text)}</div>` +
    (cites.length
      ? `<div class="citations">${cites.map((c) => `<button class="citation" data-file-id="${escapeHtml(c.file_id || "")}" data-page="${Number(c.page)}">${escapeHtml(c.subject)} · 第 ${c.page} 页　${escapeHtml(c.snippet)}…</button>`).join("")}</div>`
      : "");
  let box = $("#messages");
  if (box.querySelector(".welcome")) box.innerHTML = "";
  box.append(el);
  el.querySelectorAll(".citation").forEach((button) =>
    button.addEventListener("click", () =>
      openCitation(button.dataset.fileId, Number(button.dataset.page)),
    ),
  );
  box.scrollTop = box.scrollHeight;
}
async function translate() {
  let t = $("#translateText").value.trim();
  if (!t) return;
  let r = await api("/api/translate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: t }),
  });
  $("#translateResult").textContent = r.translation;
}
async function shot(e) {
  e.preventDefault();
  let r = await api("/api/screenshot_qa", {
    method: "POST",
    body: new FormData(e.target),
  });
  $("#shotResult").textContent = r.answer;
}
document.addEventListener("mouseup", async () => {
  const sel = window.getSelection();
  const text = sel?.toString().trim();
  const anchor =
    sel?.anchorNode?.nodeType === 1
      ? sel.anchorNode
      : sel?.anchorNode?.parentElement;
  if (
    !text ||
    text.length < 2 ||
    !(anchor?.closest(".reader-text") || anchor?.closest(".pdf-text-layer"))
  )
    return;
  const range = sel.getRangeAt(0);
  const rect = range.getBoundingClientRect();
  const old = document.querySelector(".translation-popover");
  if (old) old.remove();
  const pop = document.createElement("div");
  pop.className = "translation-popover";
  pop.style.left =
    Math.min(window.innerWidth - 320, Math.max(14, rect.left)) + "px";
  pop.style.top = Math.min(window.innerHeight - 100, rect.bottom + 10) + "px";
  pop.innerHTML = "<small>DEEPSEEK 正在翻译</small>…";
  document.body.appendChild(pop);
  setTimeout(() => pop.remove(), 8000);
  try {
    const result = await api("/api/translate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        text,
        file_id: anchor.closest("[data-file-id]")?.dataset.fileId,
        page:
          Number(anchor.closest("[data-file-id]")?.dataset.page) || undefined,
      }),
    });
    if (pop.isConnected)
      pop.innerHTML = `<small>智能译注</small>${escapeHtml(result.translation)}`;
  } catch (e) {
    if (pop.isConnected) pop.textContent = "翻译失败，请检查模型设置。";
  }
});
function dismissTranslation() {
  document.querySelector(".translation-popover")?.remove();
}
document.addEventListener("selectionchange", () => {
  if (!window.getSelection()?.toString().trim()) dismissTranslation();
});
document.addEventListener("pointerdown", (event) => {
  if (!event.target.closest(".translation-popover")) dismissTranslation();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") dismissTranslation();
});
window.addEventListener("blur", dismissTranslation);
async function loadSettings() {
  const data = await api("/api/settings");
  $("#modelSelect").innerHTML = data.models
    .map(
      (m) =>
        `<option value="${m}" ${m === data.model ? "selected" : ""}>${m}</option>`,
    )
    .join("");
  $("#settingStatus").textContent = `当前：${data.model}`;
}
async function saveSettings() {
  const model = $("#modelSelect").value;
  const data = await api("/api/settings", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model }),
  });
  $("#settingStatus").textContent = data.message;
  toast(data.message);
}
async function syncApiState() {
  try {
    const state = await api("/api/settings");
    const badge = document.querySelector(".online");
    if (state.api_connected) {
      badge.textContent = "● DeepSeek 已连接";
      document.querySelector(".agentnote").innerHTML =
        "<b>总控 Agent</b> 已连接 DeepSeek · 跨科目检索已启用";
    } else {
      badge.textContent = "● 等待 API 配置";
    }
  } catch (e) {}
}
