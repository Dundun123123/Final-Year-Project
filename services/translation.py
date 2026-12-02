"""Model translation with local fallback terms."""

import hashlib
import json
import re
from pathlib import Path
from tempfile import NamedTemporaryFile

from prompts.translation_prompts import (
    CONTEXTUAL_TRANSLATION_SYSTEM_PROMPT,
    TRANSLATION_SYSTEM_PROMPT,
    contextual_translation_user_prompt,
)


def translate_text(source: str, call_model) -> str:
    return call_model(
        [
            {
                "role": "system",
                "content": TRANSLATION_SYSTEM_PROMPT,
            },
            {"role": "user", "content": source},
        ],
        300,
    ) or {
        "knowledge base": "知识库",
        "machine learning": "机器学习",
        "neural network": "神经网络",
        "signal": "信号",
        "system": "系统",
    }.get(
        source.lower(), "翻译服务暂时不可用，请检查网络或模型设置。"
    )


def _excerpt(text: str, source: str, limit: int) -> str:
    pattern = re.escape(source.strip())
    match = re.search(pattern, text, re.IGNORECASE)
    start = max(0, match.start() - limit // 3) if match else 0
    return text[start : start + limit]


def _markdown_context(path: Path, page: int, source: str) -> tuple[str, str]:
    try:
        content = path.read_bytes()
    except FileNotFoundError:
        return "", ""

    text = content.decode("utf-8")
    sections = re.split(
        r"(?im)^#{1,6}\s*(?:第\s*(\d+)\s*页|page\s+(\d+))[^\n]*\n", text
    )
    for index in range(1, len(sections), 3):
        if int(sections[index] or sections[index + 1]) == page:
            text = sections[index + 2]
            break
    return _excerpt(text, source, 850), hashlib.sha256(content).hexdigest()


def translate_selection(
    source: str,
    file_name: str,
    subject: str,
    page: int,
    page_text: str,
    first_path: Path,
    second_path: Path,
    cache_dir: Path,
    model_name: str,
    call_model,
) -> tuple[str, bool]:
    first, first_version = _markdown_context(first_path, page, source)
    second, second_version = _markdown_context(second_path, page, source)
    user_prompt = contextual_translation_user_prompt(
        source,
        file_name,
        subject,
        page,
        _excerpt(page_text, source, 1200),
        first,
        second,
    )
    identity = json.dumps(
        [
            model_name,
            CONTEXTUAL_TRANSLATION_SYSTEM_PROMPT,
            user_prompt,
            first_version,
            second_version,
        ],
        ensure_ascii=False,
    )
    key = hashlib.sha256(identity.encode("utf-8")).hexdigest()
    cache_file = cache_dir / f"{key}.txt"
    try:
        return cache_file.read_text(encoding="utf-8"), True
    except FileNotFoundError:
        pass

    result = call_model(
        [
            {"role": "system", "content": CONTEXTUAL_TRANSLATION_SYSTEM_PROMPT},
            {"role": "user", "content": user_prompt},
        ],
        300,
    )
    if not result or not result.strip():
        return "翻译服务暂时不可用，请检查网络或模型设置。", False

    result = result.strip()
    cache_dir.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(
        dir=cache_dir, encoding="utf-8", mode="w", delete=False
    ) as temporary:
        temp_path = Path(temporary.name)
        try:
            temporary.write(result)
            temporary.close()
            temp_path.replace(cache_file)
        finally:
            temp_path.unlink(missing_ok=True)
    return result, False
