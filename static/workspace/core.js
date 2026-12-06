/* Shared API, modal and navigation helpers. */
const $ = (s) => document.querySelector(s);
let files = [];
function apiErrorMessage(payload) {
  const detail = payload?.detail ?? payload;
  if (Array.isArray(detail))
    return detail
      .map((item) => {
        const field = Array.isArray(item?.loc)
          ? item.loc.filter((part) => part !== "body").join(" / ")
          : "";
        return `${field ? `${field}：` : ""}${item?.msg || "提交内容不正确"}`;
      })
      .join("；");
  if (typeof detail === "string") return detail;
  if (detail && typeof detail === "object")
    return detail.message || "请求失败，请检查填写内容";
  return "请求失败";
}
async function api(url, opt) {
  const r = await fetch(url, opt);
  const payload = await r.json().catch(() => null);
  if (!r.ok) throw new Error(apiErrorMessage(payload));
  return payload;
}
function toast(t) {
  const x = $("#toast");
  x.textContent = t;
  x.style.display = "block";
  setTimeout(() => (x.style.display = "none"), 2800);
}
document.querySelectorAll("button.nav").forEach((button) => {
  button.onclick = () => {
    const page = button.dataset.page;
    const title = page === "workspace" ? "学习工作台" : "我的知识库";
    openPage(page, title, title);
    if (page === "library") loadFiles().catch((error) => toast(error.message));
  };
});
function openModal(title, html) {
  $("#modalTitle").textContent = title;
  $("#modalContent").innerHTML = html;
  $("#modal").classList.add("open");
}
function closeModal() {
  $("#modal").classList.remove("open");
}
function escapeHtml(s) {
  return s.replace(
    /[&<>"]/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c],
  );
}
function openPage(id, name, title) {
  document
    .querySelectorAll(".nav,.page")
    .forEach((x) => x.classList.remove("active", "shown"));
  document.querySelector(`[data-page="${id}"]`)?.classList.add("active");
  $("#" + id).classList.add("shown");
  $("#pageName").textContent = name;
  $("#headline").textContent = title;
  window.classroomViewChanged?.();
}
