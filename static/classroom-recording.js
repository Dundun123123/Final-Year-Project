/* One continuous microphone stream; page transitions mark recording boundaries. */
(() => {
  const zh = () => localStorage.getItem("knowledge-island-language") !== "en";
  const tx = (a, b) => (zh() ? a : b);
  const get = (s) => document.querySelector(s);
  const panel = document.createElement("section");
  panel.className = "classroom-recorder";
  panel.innerHTML =
    '<button type="button" id="classroom-toggle"></button><button type="button" id="classroom-import"></button><input type="file" id="classroom-audio-file" accept=".wav,.mp3,.flac,.ogg,.m4a,.aac,.webm,.mp4" hidden><div class="classroom-info"><strong id="classroom-status" role="status"></strong><small id="classroom-timeline"></small></div><button type="button" id="classroom-review" hidden></button>';
  get("#workspacePdfCanvas").before(panel);
  const toggle = get("#classroom-toggle"),
    review = get("#classroom-review");
  const importButton = get("#classroom-import"),
    audioInput = get("#classroom-audio-file");
  const status = get("#classroom-status"),
    timeline = get("#classroom-timeline");
  const dialog = document.createElement("dialog");
  dialog.className = "classroom-review";
  dialog.innerHTML =
    '<div class="classroom-review-head"><h2></h2><button type="button" data-close>×</button></div><div class="classroom-review-pages"></div><div class="classroom-review-actions"><button type="button" data-save></button><button type="button" data-discard></button></div><p role="status"></p>';
  document.body.append(dialog);
  let state = "idle",
    stream,
    context,
    source,
    processor,
    mute,
    started,
    timer,
    recordingId,
    rate,
    total = 0,
    segments = [],
    current = null,
    drafts = [],
    imported = null;
  function activePage() {
    return get("#reader").classList.contains("shown")
      ? { file_id: readerFileId, page: readerData[readerPage]?.page }
      : { file_id: workspaceFileId, page: workspaceData[workspacePage]?.page };
  }
  window.classroomViewChanged = () => {
    if (get("#reader").classList.contains("shown"))
      get(".reader-shell").before(panel);
    else if (get("#workspace").classList.contains("shown"))
      get("#workspacePdfCanvas").before(panel);
    const target = activePage();
    if (
      get("#reader").classList.contains("shown") ||
      get("#workspace").classList.contains("shown")
    )
      pageChanged(target.file_id, target.page);
  };
  const clock = (seconds) => {
    const s = Math.max(0, Math.floor(seconds));
    return [Math.floor(s / 60), s % 60]
      .map((n) => String(n).padStart(2, "0"))
      .join(":");
  };
  function pageChanged(fileId, page) {
    if (state !== "recording" || !fileId || !page) return;
    if (current?.file_id === fileId && current?.page === page) return;
    if (current) current.end = total;
    current = { file_id: fileId, page, start: total, end: total, blocks: [] };
    segments.push(current);
    update();
  }
  window.classroomPageChanged = (fileId, page, view = "workspace") => {
    if (get("#" + view).classList.contains("shown")) pageChanged(fileId, page);
  };
  function update() {
    toggle.textContent =
      state === "recording"
        ? tx("■ 结束录音", "■ Stop recording")
        : state === "processing"
          ? tx("正在转写…", "Transcribing…")
          : state === "starting"
            ? tx("正在启动…", "Starting…")
            : state === "failed"
              ? tx("重试转写", "Retry transcription")
              : state === "review"
                ? tx("查看课堂笔记", "Review notes")
                : tx("● 课堂录音", "● Class recording");
    toggle.disabled = ["starting", "processing", "saving"].includes(state);
    toggle.classList.toggle("recording", state === "recording");
    importButton.textContent = tx("↑ 导入语音文件", "↑ Import audio");
    importButton.disabled = state !== "idle";
    review.hidden = !["review", "failed"].includes(state);
    review.textContent =
      state === "failed"
        ? tx("放弃录音", "Discard recording")
        : tx("确认保存", "Review & save");
    if (state === "recording") {
      status.textContent =
        tx("录音中", "Recording") +
        " " +
        clock((performance.now() - started) / 1000);
      timeline.textContent =
        tx("当前第", "Page") +
        " " +
        current?.page +
        " · " +
        segments.length +
        " " +
        tx("段", "segments");
    } else if (state === "idle") {
      status.textContent = tx("连续课堂录音", "Continuous class recording");
      timeline.textContent = tx(
        "翻页时自动记录时间，结束后按页转写",
        "Turn pages freely; transcribe by page after stopping",
      );
    }
  }
  async function start() {
    const target = activePage();
    if (!target.page) return toast(tx("请先打开 PDF", "Open a PDF first"));
    state = "starting";
    update();
    try {
      await api("/api/notes?file_id=" + encodeURIComponent(target.file_id));
      if (!navigator.mediaDevices?.getUserMedia)
        throw Error(tx("浏览器无法使用麦克风", "Microphone unavailable"));
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: false,
          noiseSuppression: false,
        },
      });
      try {
        context = new AudioContext({ sampleRate: 16000 });
      } catch {
        context = new AudioContext();
      }
      await context.resume();
      rate = context.sampleRate;
      source = context.createMediaStreamSource(stream);
      processor = context.createScriptProcessor(1024, 1, 1);
      mute = context.createGain();
      mute.gain.value = 0;
      total = 0;
      segments = [];
      drafts = [];
      current = null;
      imported = null;
      recordingId = crypto.randomUUID();
      started = performance.now();
      state = "recording";
      const displayed = activePage();
      pageChanged(
        displayed.file_id || target.file_id,
        displayed.page || target.page,
      );
      processor.onaudioprocess = (e) => {
        if (state !== "recording" || !current) return;
        const input = e.inputBuffer.getChannelData(0),
          block = new Int16Array(input.length);
        for (let i = 0; i < input.length; i++)
          block[i] = Math.max(-32768, Math.min(32767, input[i] * 32767));
        current.blocks.push(block);
        total += block.length;
        current.end = total;
      };
      source.connect(processor);
      processor.connect(mute);
      mute.connect(context.destination);
      timer = setInterval(update, 500);
      stream.getAudioTracks().forEach((track) =>
        track.addEventListener(
          "ended",
          () => {
            if (state === "recording") stop();
          },
          { once: true },
        ),
      );
      update();
    } catch (e) {
      cleanup();
      state = "idle";
      update();
      status.textContent =
        e.message || tx("无法开始录音", "Could not start recording");
    }
  }
  function cleanup() {
    clearInterval(timer);
    processor?.disconnect();
    source?.disconnect();
    mute?.disconnect();
    stream?.getTracks().forEach((t) => t.stop());
    if (context && context.state !== "closed") context.close().catch(() => {});
    processor = source = mute = stream = context = null;
  }
  function wav(blocks, sampleRate) {
    const size = blocks.reduce((n, b) => n + b.length, 0),
      buffer = new ArrayBuffer(44 + size * 2),
      view = new DataView(buffer);
    const str = (off, s) =>
      [...s].forEach((c, i) => view.setUint8(off + i, c.charCodeAt(0)));
    str(0, "RIFF");
    view.setUint32(4, 36 + size * 2, true);
    str(8, "WAVE");
    str(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    str(36, "data");
    view.setUint32(40, size * 2, true);
    let offset = 44;
    for (const block of blocks) {
      for (const sample of block) {
        view.setInt16(offset, sample, true);
        offset += 2;
      }
    }
    return new Blob([buffer], { type: "audio/wav" });
  }
  function parts() {
    const result = [];
    for (const segment of segments) {
      let blocks = [],
        count = 0,
        start = segment.start;
      for (const block of segment.blocks) {
        blocks.push(block);
        count += block.length;
        if (count >= rate * 40) {
          result.push({ ...segment, blocks, start, end: start + count });
          start += count;
          blocks = [];
          count = 0;
        }
      }
      if (count) result.push({ ...segment, blocks, start, end: start + count });
    }
    return result;
  }
  let pendingParts = [];
  async function stop() {
    if (state !== "recording") return;
    state = "processing";
    cleanup();
    pendingParts = parts();
    update();
    if (!pendingParts.length) {
      state = "idle";
      update();
      return;
    }
    await transcribe();
  }
  async function transcribe() {
    state = "processing";
    update();
    try {
      for (let i = 0; i < pendingParts.length; i++) {
        const part = pendingParts[i];
        if (part.done) continue;
        status.textContent =
          tx("本地转写", "Local transcription") +
          " " +
          (i + 1) +
          " / " +
          pendingParts.length;
        timeline.textContent =
          tx("第", "Page") +
          " " +
          part.page +
          " · " +
          clock(part.start / rate) +
          "–" +
          clock(part.end / rate);
        const body = new FormData();
        body.append("audio", wav(part.blocks, rate), "classroom.wav");
        try {
          const result = await api("/api/notes/transcribe", {
            method: "POST",
            body,
          });
          part.text = result.text;
          part.done = true;
        } catch (e) {
          if (e.message.includes("未识别到文字")) {
            part.text = "";
            part.done = true;
          } else throw e;
        }
      }
      const grouped = new Map();
      for (const p of pendingParts) {
        if (!p.text?.trim()) continue;
        const key = p.file_id + ":" + p.page;
        if (!grouped.has(key))
          grouped.set(key, { file_id: p.file_id, page: p.page, content: "" });
        grouped.get(key).content +=
          (grouped.get(key).content ? "\n\n" : "") +
          "[" +
          clock(p.start / rate) +
          "–" +
          clock(p.end / rate) +
          "] " +
          p.text.trim();
      }
      drafts = [...grouped.values()];
      state = "review";
      update();
      status.textContent = tx("录音转写完成", "Transcription complete");
      timeline.textContent =
        drafts.length + " " + tx("页课堂笔记待确认", "pages ready to review");
      showReview();
    } catch (e) {
      state = "failed";
      update();
      status.textContent = tx(
        "转写未完成，录音仍保留在当前页面",
        "Transcription incomplete; recording is retained in this tab",
      );
      timeline.textContent = e.message;
    }
  }
  function showReview() {
    dialog.querySelector("h2").textContent = tx(
      "确认课堂笔记",
      "Review class notes",
    );
    dialog.querySelector("[data-save]").textContent = tx(
      "保存全部笔记",
      "Save all notes",
    );
    dialog.querySelector("[data-discard]").textContent = tx(
      "放弃录音",
      "Discard recording",
    );
    dialog.querySelector(".classroom-review-pages").innerHTML = drafts.length
      ? drafts
          .map(
            (p, i) =>
              `<label><strong>${escapeHtml(files.find((f) => f.file_id === p.file_id)?.file_name || "PDF")} · ${tx("第", "Page")} ${p.page} ${tx("页", "")}</strong><textarea data-index="${i}" rows="5">${escapeHtml(p.content)}</textarea></label>`,
          )
          .join("")
      : `<p>${tx("未识别到有效语音。", "No speech recognized.")}</p>`;
    dialog.querySelector("[data-save]").disabled = !drafts.length;
    if (!dialog.open) dialog.showModal();
  }
  dialog.querySelector("[data-close]").onclick = () => dialog.close();
  dialog.querySelector(".classroom-review-pages").oninput = (e) => {
    if (e.target.matches("textarea"))
      drafts[Number(e.target.dataset.index)].content = e.target.value;
  };
  dialog.querySelector("[data-discard]").onclick = () => {
    if (
      !confirm(tx("放弃本次未保存的录音？", "Discard this unsaved recording?"))
    )
      return;
    dialog.close();
    reset();
  };
  function reset() {
    state = "idle";
    segments = [];
    pendingParts = [];
    drafts = [];
    current = null;
    imported = null;
    update();
  }
  importButton.onclick = () => {
    const target = activePage();
    if (!target.page) return toast(tx("请先打开 PDF", "Open a PDF first"));
    audioInput.dataset.fileId = target.file_id;
    audioInput.dataset.page = target.page;
    audioInput.click();
  };
  audioInput.onchange = () => {
    const file = audioInput.files[0];
    audioInput.value = "";
    if (!file || state !== "idle") return;
    imported = {
      file,
      file_id: audioInput.dataset.fileId,
      page: Number(audioInput.dataset.page),
    };
    recordingId = crypto.randomUUID();
    transcribeImported();
  };
  async function transcribeImported() {
    state = "processing";
    update();
    status.textContent = tx(
      "正在本地转写语音文件…",
      "Transcribing audio locally…",
    );
    timeline.textContent = tx("目标页", "Target page") + " " + imported.page;
    try {
      await api("/api/notes?file_id=" + encodeURIComponent(imported.file_id));
      const body = new FormData();
      body.append("audio", imported.file);
      const result = await api("/api/notes/transcribe", {
        method: "POST",
        body,
      });
      drafts = [
        {
          file_id: imported.file_id,
          page: imported.page,
          content: result.text,
        },
      ];
      state = "review";
      update();
      status.textContent = tx("语音转写完成", "Audio transcription complete");
      showReview();
    } catch (e) {
      state = "failed";
      update();
      status.textContent = tx(
        "语音文件转写失败，可重试",
        "Audio transcription failed; retry available",
      );
      timeline.textContent = e.message;
    }
  }
  dialog.querySelector("[data-save]").onclick = async () => {
    const pages = drafts.filter((p) => p.content.trim());
    if (!pages.length) return;
    const button = dialog.querySelector("[data-save]");
    button.disabled = true;
    state = "saving";
    update();
    try {
      await api("/api/classroom/save", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_id: recordingId, pages }),
      });
      dialog.close();
      reset();
      toast(tx("课堂笔记已按页保存", "Class notes saved by page"));
      await refreshWorkspaceNotes();
      if (readerFileId && pages.some((p) => p.file_id === readerFileId)) {
        const file = readerFileId;
        const updated = await api(
          "/api/files/" + encodeURIComponent(file) + "/pages",
        );
        if (readerFileId === file) {
          readerData = updated;
          renderPdfPage();
        }
      }
    } catch (e) {
      if (state !== "idle") {
        state = "review";
        update();
        dialog.querySelector("p[role=status]").textContent = e.message;
      } else toast(e.message);
    } finally {
      button.disabled = false;
    }
  };
  toggle.onclick = () => {
    if (state === "idle") start();
    else if (state === "recording") stop();
    else if (state === "failed") imported ? transcribeImported() : transcribe();
    else if (state === "review") showReview();
  };
  review.onclick = () => {
    if (state === "failed") {
      if (
        confirm(tx("放弃本次未保存的录音？", "Discard this unsaved recording?"))
      )
        reset();
    } else showReview();
  };
  window.addEventListener("beforeunload", (e) => {
    if (state !== "idle") {
      e.preventDefault();
      e.returnValue = "";
    }
  });
  let previousLanguage = zh();
  document.addEventListener("knowledge-island-language-change", () => {
    if (previousLanguage !== zh()) {
      previousLanguage = zh();
      update();
    }
  });
  update();
})();
