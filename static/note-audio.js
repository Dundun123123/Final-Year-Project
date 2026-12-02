function setupNoteAudio(pop) {
  const editor = pop.querySelector('textarea');
  editor.insertAdjacentHTML('afterend', `
    <div class="note-actions note-audio-actions">
      <input type="file" accept=".wav,.mp3,.flac,.ogg,.m4a,.aac,.webm,.mp4" hidden>
      <button type="button" class="cancel-note import-audio">导入录音</button>
      <button type="button" class="cancel-note dictate-audio">实时听写</button>
    </div>
    <small class="note-audio-status" role="status"></small>
  `);
  pop.style.maxHeight = 'calc(100vh - 20px)';
  pop.style.overflowY = 'auto';
  const top = Math.max(10, Math.min(pop.offsetTop, window.innerHeight - pop.offsetHeight - 10));
  pop.style.top = top + 'px';
  const input = pop.querySelector('input[type="file"]');
  const importButton = pop.querySelector('.import-audio');
  const dictateButton = pop.querySelector('.dictate-audio');
  const status = pop.querySelector('.note-audio-status');
  const save = pop.querySelector('.save-note');
  let recognition;
  let upload;

  function appendText(text) {
    const value = text.trim();
    if (pop.isConnected && value) {
      editor.value += (editor.value.trim() ? '\n' : '') + value;
    }
  }

  importButton.onclick = () => input.click();
  input.onchange = async () => {
    const file = input.files[0];
    input.value = '';
    if (!file) return;
    upload = new AbortController();
    importButton.disabled = dictateButton.disabled = save.disabled = true;
    status.textContent = '正在本地转写录音…';
    const body = new FormData();
    body.append('audio', file);

    try {
      const result = await api('/api/notes/transcribe', {method: 'POST', body, signal: upload.signal});
      appendText(result.text);
      status.textContent = '转写完成，可编辑后保存。';
    } catch (error) {
      if (error.name !== 'AbortError') status.textContent = error.message;
    } finally {
      upload = undefined;
      importButton.disabled = dictateButton.disabled = save.disabled = false;
    }
  };

  dictateButton.onclick = () => {
    if (recognition) {
      dictateButton.disabled = true;
      recognition.stop();
      return;
    }
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      status.textContent = '当前浏览器不支持实时听写，可导入录音转写。';
      return;
    }
    const listening = new SpeechRecognition();
    listening.lang = /[\u3400-\u9fff]/.test(editor.value || pendingNote?.selected_text || '')
      ? 'zh-CN' : document.documentElement.lang || 'zh-CN';
    listening.continuous = true;
    listening.onresult = event => {
      for (let i = event.resultIndex; i < event.results.length; i++) {
        if (event.results[i].isFinal) appendText(event.results[i][0].transcript);
      }
    };
    listening.onerror = event => {
      status.textContent = event.error === 'not-allowed'
        ? '无法使用麦克风，请检查浏览器权限。' : '实时听写中断，可重试或导入录音。';
    };
    listening.onend = () => {
      recognition = undefined;
      importButton.disabled = dictateButton.disabled = save.disabled = false;
      dictateButton.textContent = '实时听写';
      if (status.textContent.startsWith('正在听写')) status.textContent = '听写已结束。';
    };
    try {
      listening.start();
      recognition = listening;
      importButton.disabled = save.disabled = true;
      dictateButton.textContent = '停止听写';
      status.textContent = '正在听写，由浏览器语音服务处理。';
    } catch {
      status.textContent = '无法启动实时听写。';
    }
  };

  pop.closeAudio = () => {
    upload?.abort();
    recognition?.abort();
  };
}
