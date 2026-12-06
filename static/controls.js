/* Icon paths from Lucide (ISC): github.com/lucide-icons/lucide */
(() => {
  const path = {
    upload: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4 M17 8l-5-5-5 5 M12 3v12",
    languages:
      "m5 8 6 6 M4 14l6-6 2-3 M2 5h12 M7 2h1 M22 22l-5-10-5 10 M14 18h6",
    minus: "M5 12h14",
    plus: "M12 5v14 M5 12h14",
    left: "m15 18-6-6 6-6",
    right: "m9 18 6-6-6-6",
    pen: "M12 20h9 M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z",
    settings:
      "M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.38a2 2 0 0 0-.73-2.73l-.15-.09a2 2 0 0 1-1-1.74v-.51a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2 M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7",
    send: "m22 2-7 20-4-9-9-4Z M22 2 11 13",
  };
  const words = {
    upload: ["上传课件", "Upload PDF"],
    language: ["中文", "EN"],
    zoomOut: ["缩小", "Zoom out"],
    zoomIn: ["放大", "Zoom in"],
    previous: ["上一页", "Previous page"],
    next: ["下一页", "Next page"],
    note: ["PDF 标注笔记", "Annotate PDF"],
    voiceNote: ["标注与语音笔记", "Annotation & voice notes"],
    settings: ["模型设置", "Model settings"],
    send: ["发送", "Send"],
  };
  const icon = (name) =>
    `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path[name]}"></path></svg>`;
  const english = () =>
    localStorage.getItem("knowledge-island-language") === "en";
  function set(button, key, name, compact = false, primary = false) {
    if (!button || button.dataset.kiControl === key) return;
    button.dataset.kiControl = key;
    button.dataset.kiIcon = name;
    button.classList.add("ki-control");
    if (compact) button.classList.add("ki-icon");
    if (primary) button.classList.add("ki-primary");
    button.innerHTML = `${icon(name)}<span class="ki-control-label"></span>`;
    update(button);
  }
  function update(button) {
    const key = button.dataset.kiControl;
    if (!key) return;
    const label = words[key]?.[english() ? 1 : 0] || "",
      text = button.querySelector(".ki-control-label");
    if (text && text.textContent !== label) text.textContent = label;
    if (button.title !== label) button.title = label;
    if (button.getAttribute("aria-label") !== label)
      button.setAttribute("aria-label", label);
  }
  function sync() {
    set(
      document.querySelector(".topactions .outline"),
      "upload",
      "upload",
      false,
      true,
    );
    set(
      document.querySelector(".topactions .round"),
      "settings",
      "settings",
      true,
    );
    set(
      document.querySelector(".app-language"),
      "language",
      "languages",
      false,
    );
    document
      .querySelectorAll(
        ".workspace-pdf-tools button:not(#workspaceNoteModeButton)",
      )
      .forEach((button, index) =>
        set(
          button,
          ["zoomOut", "zoomIn", "previous", "next"][index],
          ["minus", "plus", "left", "right"][index],
          true,
        ),
      );
    set(
      document.querySelector("#workspaceNoteModeButton"),
      "voiceNote",
      "pen",
      false,
    );
    set(document.querySelector("#noteModeButton"), "note", "pen", false);
    document
      .querySelectorAll(".pdf-toolbar button")
      .forEach((button, index) =>
        set(
          button,
          index ? "next" : "previous",
          index ? "right" : "left",
          false,
        ),
      );
    document
      .querySelectorAll(".chatcard form button")
      .forEach((button) => set(button, "send", "send", false, true));
    document.querySelectorAll(".reader-tools button").forEach((button) => {
      if (button.id === "noteModeButton") return;
      button.classList.add("ki-control");
    });
    document.querySelectorAll("[data-ki-control]").forEach(update);
  }
  let queued = false;
  const schedule = () => {
    if (!queued) {
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        sync();
      });
    }
  };
  document.addEventListener("knowledge-island-language-change", sync);
  new MutationObserver(schedule).observe(document.documentElement, {
    childList: true,
    subtree: true,
  });
  document.readyState === "loading"
    ? document.addEventListener("DOMContentLoaded", sync)
    : sync();
})();
