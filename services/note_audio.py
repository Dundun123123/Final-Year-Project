"""Local transcription for imported note recordings."""

from functools import lru_cache
from pathlib import Path
from threading import Lock

_model_lock = Lock()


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
        results = _load_model(model_dir).transcribe(audio=str(path), language=None)
    return "\n".join(result.text.strip() for result in results if result.text.strip())
