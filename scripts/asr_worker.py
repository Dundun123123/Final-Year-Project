"""JSON-lines worker for the existing dedicated Qwen3-ASR environment."""

import json
import sys
from contextlib import redirect_stdout
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from services.note_audio import _load_model  # noqa: E402


def main():
    protocol = sys.stdout
    model_dir = Path(sys.argv[1])
    for line in sys.stdin:
        try:
            with redirect_stdout(sys.stderr):
                request = json.loads(line)
                results = _load_model(model_dir).transcribe(
                    audio=request["path"], language=None
                )
                text = "\n".join(r.text.strip() for r in results if r.text.strip())
            response = {"text": text}
        except Exception as error:
            response = {"error": f"ASR: {type(error).__name__}: {error}"}
        print(json.dumps(response, ensure_ascii=True), file=protocol, flush=True)


if __name__ == "__main__":
    main()
