const $ = (s) => document.querySelector(s);
const en = () => localStorage.getItem("knowledge-island-language") === "en";
const t = (zh, english) => (en() ? english : zh);
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
let books = [],
  options = {},
  opened = null;
async function api(url, method = "GET", body) {
  const res = await fetch("/api" + url, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  });
  if (res.status === 401) {
    location.href = "/login?next=community";
    throw Error(t("请先登录", "Sign in first"));
  }
  const data = await res.json();
  if (!res.ok)
    throw Error(
      typeof data.detail === "string"
        ? data.detail
        : t("操作失败", "Action failed"),
    );
  return data;
}
function language() {
  document.documentElement.lang = en() ? "en" : "zh-CN";
  $("#language").textContent = en() ? "中文" : "EN";
  document.querySelectorAll("[data-en]").forEach((el) => {
    el.dataset.zh ??= el.textContent;
    el.textContent = en() ? el.dataset.en : el.dataset.zh;
  });
  $("#search").placeholder = t(
    "搜索科目、学校、作者或标题",
    "Search subject, university, author or title",
  );
  render();
}
$("#language").onclick = () => {
  localStorage.setItem("knowledge-island-language", en() ? "zh" : "en");
  language();
};
function render() {
  const q = $("#search").value.toLowerCase();
  const filter = $("#filter").value;
  const list = books.filter(
    (b) =>
      [b.title, b.subject, b.author, b.university, b.major]
        .join(" ")
        .toLowerCase()
        .includes(q) &&
      (filter === "all" || (filter === "mine" ? b.mine : b.full_access)),
  );
  $("#books").innerHTML = list.length
    ? list
        .map(
          (b) =>
            `<article class="book"><div class="book-cover"><article><b>${esc(b.subject)} · ${t("第 1 页", "Page 1")}</b>${esc(b.cover)}</article></div><h3>${esc(b.title)}</h3><p>${esc(b.author)} · ${esc(b.subject)}</p><p>${esc(b.university)} · ${esc(b.major)}</p><p>${b.page_count} ${t("页笔记", "note pages")} · ★ ${b.likes}</p><div class="book-actions"><button class="mint" data-read="${esc(b.book_id)}">${b.full_access ? t("免费阅读", "Read") : t("免费预览 5 页", "Preview 5 pages")}</button><span class="credits">${b.full_access ? t("已开放", "Available") : `◆ ${b.price}`}</span><button data-like="${esc(b.book_id)}" ${b.mine || b.liked ? "disabled" : ""}>${b.liked ? "★" : "☆"} ${t("点赞", "Like")}</button>${b.mine ? `<button data-withdraw="${esc(b.book_id)}">${t("撤回", "Withdraw")}</button>` : ""}</div></article>`,
        )
        .join("")
    : `<div class="empty">${t("暂时没有符合条件的笔记。你可以将工作台笔记发布到社区。", "No matching notes yet. Publish notes from your workspace to get started.")}</div>`;
}
async function load() {
  try {
    const [items, credits] = await Promise.all([
      api("/community/books"),
      api("/credits"),
    ]);
    books = items;
    $("#balance").textContent = "◆ " + credits.balance;
    render();
  } catch (e) {
    $("#status").textContent = e.message;
  }
}
async function read(id) {
  opened = id;
  const result = await api("/community/books/" + encodeURIComponent(id));
  $("#reader-title").textContent = result.title;
  $("#reader-content").innerHTML =
    result.pages
      .map(
        (p) =>
          `<section class="note-page"><strong>${t("笔记第", "Note page")} ${p.position} / ${result.page_count} · ${t("原课件第", "Source page")} ${p.source_page}</strong>${esc(p.content)}</section>`,
      )
      .join("") +
    (result.full_access
      ? ""
      : `<div class="locked">${t("剩余笔记需要积分解锁", "Remaining pages require credits")} · ${result.page_count - 5} ${t("页", "pages")}</div>`);
  $("#reader-actions").innerHTML = result.full_access
    ? `<button id="download-notes" class="primary">${t("下载笔记", "Download notes")}</button><p id="download-status" role="status"></p>`
    : `<button id="unlock" class="primary">${t("解锁全文", "Unlock all pages")} · ◆ ${result.price}</button><p>${t("余额", "Balance")}: ${result.balance}</p>`;
  if (!$("#reader").open) $("#reader").showModal();
  const download = $("#download-notes");
  if (download) download.onclick = async () => {
    download.disabled = true;
    const status = $("#download-status");
    try {
      const response = await fetch("/api/community/books/" + encodeURIComponent(id) + "/download", {method: "POST"});
      if (!response.ok) throw new Error((await response.json()).detail);
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = result.title + ".txt";
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      const earned = Number(response.headers.get("X-Credits-Earned"));
      status.textContent = earned
        ? t(`下载成功，获得 ${earned} 积分。`, `Downloaded. You earned ${earned} credits.`)
        : t("下载成功。", "Downloaded.");
      await load();
    } catch (error) {
      status.textContent = error.message;
    } finally {
      download.disabled = false;
    }
  };
  if ($("#unlock"))
    $("#unlock").onclick = async () => {
      if (
        !confirm(
          t(
            `确认使用 ${result.price} 积分？`,
            `Spend ${result.price} credits?`,
          ),
        )
      )
        return;
      try {
        await api("/community/books/" + id + "/unlock", "POST");
        await read(id);
        await load();
      } catch (e) {
        alert(e.message);
      }
    };
}
$("#books").onclick = async (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  try {
    if (button.dataset.read) await read(button.dataset.read);
    if (button.dataset.like) {
      await api("/community/books/" + button.dataset.like + "/like", "POST");
      await load();
    }
    if (
      button.dataset.withdraw &&
      confirm(t("撤回这份公开笔记？", "Withdraw this publication?"))
    ) {
      await api("/community/books/" + button.dataset.withdraw, "DELETE");
      await load();
    }
  } catch (e) {
    $("#status").textContent = e.message;
  }
};
$("#search").oninput = render;
$("#filter").onchange = render;
document
  .querySelectorAll("[data-close]")
  .forEach(
    (b) => (b.onclick = () => document.getElementById(b.dataset.close).close()),
  );
const form = $("#publish-form");
function sourceOptions() {
  const group = options.groups.find(
    (g) => g.group_id === form.elements.group_id.value,
  );
  const notes = options.notes.filter((n) => !group || n.subject === group.course);
  const files = [...new Map(notes.map((n) => [n.file_id, n.file_name]))];
  const source = $("#source");
  source.disabled = files.length === 0;
  source.innerHTML = files
    .map(([id, name]) => `<option value="${esc(id)}">${esc(name)}</option>`)
    .join("") || `<option value="">${t("没有可选课件", "No PDFs with saved notes")}</option>`;
  noteOptions();
}
function noteOptions() {
  const notes = options.notes.filter((n) => n.file_id === $("#source").value);
  form.querySelector("button.primary").disabled = !notes.length;
  $("#note-options").innerHTML = notes.length
    ? notes
        .map(
          (n) =>
            `<label><input type="checkbox" name="note_id" value="${esc(n.note_id)}" checked><span>${t("原课件页", "Source page")} ${n.page} · ${esc(n.note_content.slice(0, 180))}</span></label>`,
        )
        .join("")
    : `<p>${t("当前课程没有可发布的笔记", "No saved notes in this course")}</p>`;
}
$("#publish-open").onclick = async () => {
  try {
    options = await api("/community/publish-options");
    form.elements.group_id.innerHTML = `<option value="">${t("直接发布到社区", "Publish to community")}</option>` + options.groups
      .map(
        (g) =>
          `<option value="${esc(g.group_id)}">${esc(g.name)} · ${esc(g.course)}</option>`,
      )
      .join("");
    sourceOptions();
    $("#publish-status").textContent = options.notes.length
      ? ""
      : t(
          "请先登录工作台，在 PDF 上保存一条笔记。",
          "Sign in to the workspace and save a note on a PDF first.",
        );
    $("#publisher").showModal();
  } catch (e) {
    $("#status").textContent = e.message;
  }
};
form.elements.group_id.onchange = sourceOptions;
$("#source").onchange = noteOptions;
form.onsubmit = async (e) => {
  e.preventDefault();
  const data = new FormData(form);
  const ids = data.getAll("note_id");
  if (!ids.length) {
    $("#publish-status").textContent = t("请选择笔记", "Select notes");
    return;
  }
  const button = form.querySelector("button.primary");
  button.disabled = true;
  try {
    await api("/community/books", "POST", {
      title: data.get("title"),
      group_id: data.get("group_id"),
      note_ids: ids,
      price: Number(data.get("price")),
    });
    $("#publisher").close();
    form.reset();
    await load();
  } catch (e) {
    $("#publish-status").textContent = e.message;
  } finally {
    button.disabled = false;
  }
};
const initialFilter = new URLSearchParams(location.search).get("filter");
if (["mine", "accessible"].includes(initialFilter))
  $("#filter").value = initialFilter;
language();
load();
if (new URLSearchParams(location.search).get("publish") === "1")
  $("#publish-open").click();
