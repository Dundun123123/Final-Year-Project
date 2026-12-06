"""Local transcription for imported note recordings."""

import atexit
import importlib.util
import json
import subprocess
from functools import lru_cache
from pathlib import Path
from threading import Lock

_model_lock = Lock()
_worker = None


def _stop_worker():
    global _worker
    if _worker is not None:
        _worker.terminate()
        _worker = None


atexit.register(_stop_worker)


def _transcribe_separate_environment(path, model_dir):
    global _worker
    root = Path(__file__).resolve().parents[1]
    python = root / ".asr-venv" / "Scripts" / "python.exe"
    if not python.is_file():
        raise RuntimeError("当前环境缺少 Qwen3-ASR 转写依赖。")
    if _worker is None or _worker.poll() is not None:
        _worker = subprocess.Popen(
            [
                str(python),
                "-u",
                str(root / "scripts" / "asr_worker.py"),
                str(model_dir),
            ],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            text=True,
            encoding="utf-8",
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
    try:
        _worker.stdin.write(json.dumps({"path": str(path)}, ensure_ascii=True) + "\n")
        _worker.stdin.flush()
        line = _worker.stdout.readline()
        if not line:
            raise RuntimeError("本地语音服务已退出。")
        result = json.loads(line)
    except (OSError, ValueError, RuntimeError) as error:
        _stop_worker()
        raise RuntimeError("本地语音服务通信失败。") from error
    if result.get("error"):
        raise RuntimeError(result["error"])
    return result["text"]


@lru_cache(maxsize=1)
def _load_model(model_dir: Path):
    if not model_dir.is_dir():
        raise RuntimeError("本机尚未安装 Qwen3-ASR 录音转写模型。")
    try:
        import torch
        from qwen_asr import Qwen3ASRModel
    except ImportError as error:
        raise RuntimeError("当前 Python 环境缺少 Qwen3-ASR 转写依赖。") from error

    device = "cuda:0" if torch.cuda.is_available() else "cpu"
    return Qwen3ASRModel.from_pretrained(
        str(model_dir),
        dtype=torch.bfloat16 if device.startswith("cuda") else torch.float32,
        device_map=device,
        max_inference_batch_size=1,
        max_new_tokens=512,
    )


def transcribe_note_recording(path: Path, model_dir: Path) -> str:
    with _model_lock:
        if importlib.util.find_spec("qwen_asr") is None:
            return _transcribe_separate_environment(path, model_dir)
        results = _load_model(model_dir).transcribe(audio=str(path), language=None)
    return "\n".join(result.text.strip() for result in results if result.text.strip())
