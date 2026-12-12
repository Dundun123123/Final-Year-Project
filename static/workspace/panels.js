/* Rearrange live panels without rebuilding their contents. */
(() => {
  const key = "ki-workspace-panels-v1";
  const defaults = ["pdf", "chat", "notes", "files"];
  const labels = {pdf: ["课件阅读区", "PDF reader"], chat: ["提问与检索", "Ask and search"],
    notes: ["我的课件笔记", "My notes"], files: ["已导入的 PDF", "Imported PDFs"]};
  const panels = new Map();
  let slots;
  let dragged;
  let order = defaults.slice();
  const folded = new Set();
  const heights = {};
  let readerWidth;
  let navHidden = false;
  let railHidden = false;
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const workspace = document.querySelector("#workspace");
  const nav = document.querySelector("#desk-navigation");
  const navButton = document.querySelector("#desk-nav-toggle");
  const railButton = document.querySelector("#desk-right-toggle");

  try {
    const saved = JSON.parse(localStorage.getItem(key));
    if (Array.isArray(saved?.order) && saved.order.length === defaults.length &&
        defaults.every(id => saved.order.includes(id))) order = saved.order;
    navHidden = saved?.navHidden === true;
    railHidden = saved?.railHidden === true;
    const noteIndex = order.indexOf("notes");
    if (noteIndex < 2) [order[noteIndex], order[2]] = [order[2], order[noteIndex]];
    if (Number.isFinite(saved?.readerWidth)) readerWidth = Math.min(77, Math.max(35, saved.readerWidth));
    for (const id of defaults) {
      const height = saved?.heights?.[id];
      if (Number.isFinite(height)) heights[id] = Math.min(1400, Math.max(140, height));
    }
    if (Array.isArray(saved?.folded)) defaults.filter(id => saved.folded.includes(id)).forEach(id => folded.add(id));
  } catch {}
  if (folded.delete("notes")) railHidden = true;

  function save() {
    try { localStorage.setItem(key, JSON.stringify({order, folded: [...folded], heights, readerWidth, navHidden, railHidden})); } catch {}
  }

  function collapse(id, closed) {
    const {body, toggle, resize} = panels.get(id);
    if (closed) folded.add(id);
    else folded.delete(id);
    body.hidden = resize.hidden = closed;
    toggle.textContent = closed ? "+" : "−";
    toggle.setAttribute("aria-expanded", String(!closed));
    save();
  }

  function swap(from, to) {
    if (!from || from === to) return;
    const a = order.indexOf(from);
    const b = order.indexOf(to);
    if ((from === "notes" && b < 2) || (to === "notes" && a < 2)) return;
    [order[a], order[b]] = [order[b], order[a]];
    const moving = [panels.get(from).panel, panels.get(to).panel];
    const previous = moving.map(panel => panel.getBoundingClientRect());
    const active = document.activeElement;
    slots[a].append(panels.get(to).panel);
    slots[b].append(panels.get(from).panel);
    if (active?.isConnected) active.focus({preventScroll: true});
    if (!reduceMotion.matches) moving.forEach((panel, index) => {
      panel.getAnimations().filter(animation => animation.id === "desk-swap").forEach(animation => animation.cancel());
      const next = panel.getBoundingClientRect();
      const {left, top} = previous[index];
      const animation = panel.animate(
        [{transform: `translate(${left - next.left}px,${top - next.top}px)`}, {transform: "none"}],
        {duration: 210, easing: "cubic-bezier(.22,1,.36,1)"}
      );
      animation.id = "desk-swap";
    });
    save();
  }

  function resizeHandle(horizontal, read, update, reset) {
    const handle = document.createElement("button");
    handle.type = "button";
    handle.className = horizontal ? "desk-resize-columns" : "desk-resize-height";
    const label = horizontal ? ["拖动调整列宽", "Drag to resize columns"] : ["拖动调整分区高度", "Drag to resize panel height"];
    function updateLabel() {
      handle.title = label[document.documentElement.lang.startsWith("en") ? 1 : 0];
      handle.setAttribute("aria-label", handle.title);
    }
    updateLabel();
    document.addEventListener("knowledge-island-language-change", updateLabel);
    let drag;
    const coordinate = event => horizontal ? event.clientX : event.clientY;
    handle.addEventListener("pointerdown", event => {
      if (event.button !== 0 || drag) return;
      event.preventDefault();
      drag = {id: event.pointerId, origin: coordinate(event), size: read()};
      handle.setPointerCapture(event.pointerId);
    });
    document.addEventListener("pointermove", event => {
      if (drag?.id === event.pointerId) update(drag.size + coordinate(event) - drag.origin);
    });
    function finish(event) {
      if (drag?.id !== event.pointerId) return;
      drag = undefined;
      save();
    }
    document.addEventListener("pointerup", finish);
    document.addEventListener("pointercancel", finish);
    handle.addEventListener("lostpointercapture", finish);
    handle.addEventListener("keydown", event => {
      const arrows = horizontal ? ["ArrowLeft", "ArrowRight"] : ["ArrowUp", "ArrowDown"];
      if (event.key === "Home") {
        event.preventDefault();
        reset();
      } else if (arrows.includes(event.key)) {
        event.preventDefault();
        update(read() + (event.key === arrows[0] ? -24 : 24));
        save();
      }
    });
    handle.addEventListener("dblclick", reset);
    return handle;
  }

  function create(id, element) {
    const panel = document.createElement("section");
    panel.className = "desk-panel";
    const bar = document.createElement("div");
    bar.className = "desk-panel-bar";
    const title = document.createElement("strong");
    const handle = document.createElement("button");
    handle.type = "button";
    handle.draggable = true;
    handle.textContent = "⠿";
    const toggle = document.createElement("button");
    toggle.type = "button";
    const body = document.createElement("div");
    body.className = "desk-panel-body";
    body.id = "desk-panel-" + id;
    toggle.setAttribute("aria-controls", id === "notes" ? "desk-right-rail" : body.id);
    function updateLabels() {
      const en = document.documentElement.lang.startsWith("en");
      title.textContent = labels[id][en ? 1 : 0];
      handle.title = en ? "Drag to swap panels, or use the arrow keys" : "拖拽交换分区，或使用方向键";
      handle.setAttribute("aria-label", handle.title + " · " + title.textContent);
      toggle.setAttribute("aria-label", id === "notes"
        ? (en ? "Hide notes sidebar" : "向右隐藏笔记栏")
        : (en ? "Expand or collapse " : "展开或收起") + title.textContent);
    }
    updateLabels();
    document.addEventListener("knowledge-island-language-change", updateLabels);
    bar.append(handle, title, toggle);
    body.append(element);
    function applyHeight() {
      body.style.height = heights[id] ? heights[id] + "px" : "";
      body.classList.toggle("desk-resized", Boolean(heights[id]));
    }
    applyHeight();
    const resize = resizeHandle(false, () => body.offsetHeight, height => {
      heights[id] = Math.round(Math.min(1400, Math.max(140, height)));
      applyHeight();
    }, () => {
      delete heights[id];
      applyHeight();
      save();
    });
    panel.append(bar, body, resize);
    panels.set(id, {panel, body, toggle, resize});
    collapse(id, folded.has(id));
    toggle.onclick = event => id === "notes" ? toggleRightRail(event) : collapse(id, !folded.has(id));
    handle.addEventListener("keydown", event => {
      const index = order.indexOf(id);
      const offsets = {ArrowUp:-1, ArrowDown:1, ArrowLeft:-2, ArrowRight:2};
      if (!(event.key in offsets)) return;
      event.preventDefault();
      const next = order[index + offsets[event.key]];
      if (next) swap(id, next);
    });
    handle.addEventListener("dragstart", event => {
      dragged = id;
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", id);
    });
    handle.addEventListener("dragend", () => {
      dragged = undefined;
      panels.forEach(({panel}) => panel.classList.remove("desk-drop-target"));
    });
    panel.addEventListener("dragover", event => {
      if (!dragged || dragged === id ||
          (dragged === "notes" && order.indexOf(id) < 2) ||
          (id === "notes" && order.indexOf(dragged) < 2)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      panel.classList.add("desk-drop-target");
    });
    panel.addEventListener("dragleave", event => {
      if (!panel.contains(event.relatedTarget)) panel.classList.remove("desk-drop-target");
    });
    panel.addEventListener("drop", event => {
      if (!dragged) return;
      event.preventDefault();
      panel.classList.remove("desk-drop-target");
      swap(dragged, id);
    });
  }

  function syncRails() {
    const en = document.documentElement.lang.startsWith("en");
    const right = document.querySelector("#desk-right-rail");
    document.body.classList.toggle("desk-nav-closed", navHidden);
    workspace?.classList.toggle("desk-rail-closed", railHidden);
    if (nav && navButton) {
      if (navHidden && nav.contains(document.activeElement)) navButton.focus();
      nav.inert = navHidden;
      navButton.textContent = navHidden ? (en ? "› Navigation" : "› 导航") : (en ? "‹ Navigation" : "‹ 导航");
      navButton.setAttribute("aria-expanded", String(!navHidden));
    }
    if (railButton) {
      if (railHidden && right?.contains(document.activeElement)) railButton.focus();
      if (right) right.inert = railHidden;
      railButton.textContent = railHidden ? (en ? "Notes & PDFs ‹" : "笔记与 PDF ‹") : (en ? "Notes & PDFs ›" : "笔记与 PDF ›");
      railButton.setAttribute("aria-expanded", String(!railHidden));
    }
  }

  navButton?.addEventListener("click", () => { navHidden = !navHidden; syncRails(); save(); });
  let railMotionTimer;
  function toggleRightRail(event) {
    const layout = workspace.querySelector(".desk-resizable-layout");
    const rail = document.querySelector("#desk-right-rail");
    if (layout && rail && matchMedia("(min-width:851px)").matches) {
      const width = railHidden
        ? layout.clientWidth * (1 - (readerWidth ?? 67) / 100) - 14
        : rail.getBoundingClientRect().width;
      rail.style.setProperty("--desk-sliding-width", Math.max(0, width) + "px");
    }
    if (event.detail > 0 && !reduceMotion.matches) {
      workspace.classList.add("desk-rail-moving");
      clearTimeout(railMotionTimer);
      railMotionTimer = setTimeout(() => workspace.classList.remove("desk-rail-moving"), 245);
    }
    railHidden = !railHidden;
    syncRails();
    panels.get("notes")?.toggle.setAttribute("aria-expanded", String(!railHidden));
    save();
  }
  railButton?.addEventListener("click", toggleRightRail);
  document.addEventListener("knowledge-island-language-change", syncRails);
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape") return;
    if (nav?.contains(document.activeElement)) navButton?.click();
    else if (document.querySelector("#desk-right-rail")?.contains(document.activeElement)) railButton?.click();
  });
  syncRails();

  window.mountWorkspacePanels = () => {
    if (slots) return;
    const layout = document.querySelector("#workspace .layout");
    const right = layout.querySelector(".rightcol");
    const elements = {
      pdf: layout.querySelector("#workspacePdf"), chat: layout.querySelector(".chatcard"),
      notes: right.querySelector("#workspaceNotes"), files: right.querySelector(".pdf-overview")
    };
    if (Object.values(elements).some(element => !element)) return;
    defaults.forEach(id => create(id, elements[id]));
    const left = document.createElement("div");
    left.className = "desk-lane";
    right.classList.add("desk-lane");
    const rail = document.createElement("div");
    rail.id = "desk-right-rail";
    layout.append(rail);
    rail.append(right);
    syncRails();
    layout.classList.add("desk-resizable-layout");
    function applyWidth() {
      layout.style.setProperty("--desk-reader-width", readerWidth ? readerWidth + "%" : "67%");
    }
    applyWidth();
    layout.prepend(left, resizeHandle(true, () => left.offsetWidth, width => {
      readerWidth = Math.min(77, Math.max(35, 100 * width / layout.clientWidth));
      applyWidth();
    }, () => {
      readerWidth = undefined;
      applyWidth();
      save();
    }));
    slots = order.map((id, index) => {
      const slot = document.createElement("div");
      slot.append(panels.get(id).panel);
      (index < 2 ? left : right).append(slot);
      return slot;
    });
  };
  window.expandWorkspaceReader = () => { if (panels.has("pdf")) collapse("pdf", false); };
})();