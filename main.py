from __future__ import annotations

import base64
import hashlib
import json
import logging
import os
import re
import shutil
import sqlite3
import uuid
from datetime import datetime
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Annotated

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from prompts.rag_prompts import RAG_ENGLISH_QUERY_PROMPT
from prompts.screenshot_prompts import (
    DEFAULT_SCREENSHOT_QUESTION,
    SCREENSHOT_SYSTEM_PROMPT,
)
from services.credits import reward_upload
from services.group_access import SCHEMA as GROUP_SCHEMA
from services.group_access import session_user, start_session
from services.group_sharing import create_group_router
from services.hybrid_retrieval import HybridRetriever, retrieve_for_chat
from services.llm_gateway import call_deepseek, make_deepseek_model
from services.markdown_pipeline import (
    create_first_markdown,
    first_markdown_prompt_fingerprint,
    local_first_markdown,
    update_second_markdown,
)
from services.note_audio import transcribe_note_recording
from services.pdf_extractor import extract_pdf
from services.rag_chain import (
    answer_from_documents,
    chunks_to_documents,
    citations_from_documents,
)
from services.translation import translate_selection, translate_text

logger = logging.getLogger(__name__)

ROOT = Path(__file__).parent
STORAGE = ROOT / "storage"
PDFS = STORAGE / "pdfs"
LEGACY_MARKDOWN = STORAGE / "markdown"
FIRST_MARKDOWN = STORAGE / "first_markdown"
SECOND_MARKDOWN = STORAGE / "second_markdown"
ANNOTATED = STORAGE / "annotated"
MODEL_CACHE = STORAGE / "models"
DB_PATH = ROOT / "course_kb.db"
for p in (
    PDFS,
    STORAGE / "screenshots",
    LEGACY_MARKDOWN,
    FIRST_MARKDOWN,
    SECOND_MARKDOWN,
    ANNOTATED,
):
    p.mkdir(parents=True, exist_ok=True)

app = FastAPI(title="课程学习知识库平台", version="1.0.0")
app.mount("/static", StaticFiles(directory=ROOT / "static"), name="static")
retriever = HybridRetriever(MODEL_CACHE)


def load_env():
    env_file = ROOT / ".env"
    if env_file.exists():
        for line in env_file.read_text(encoding="utf-8").splitlines():
            if "=" in line and not line.lstrip().startswith("#"):
                key, value = line.split("=", 1)
                os.environ.setdefault(key.strip(), value.strip())


load_env()


def deepseek(messages, max_tokens=800):
    """Compatibility entry point for first/second Markdown and translation."""
    return call_deepseek(messages, current_model_name(), max_tokens)


def db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    return conn


def init_db():
    with db() as c:
        c.executescript("""
        CREATE TABLE IF NOT EXISTS files (file_id TEXT PRIMARY KEY, file_name TEXT, subject TEXT, file_type TEXT, pdf_path TEXT, upload_time TEXT);
        CREATE TABLE IF NOT EXISTS chunks (chunk_id TEXT PRIMARY KEY, file_id TEXT, page INTEGER, content TEXT, bbox_json TEXT, subject TEXT);
        CREATE TABLE IF NOT EXISTS pages (file_id TEXT, page INTEGER, content TEXT, words_json TEXT, width REAL, height REAL, PRIMARY KEY(file_id, page));
        CREATE TABLE IF NOT EXISTS ner_entities (entity_id TEXT PRIMARY KEY, file_id TEXT, page INTEGER, entity_text TEXT, entity_type TEXT, bbox_json TEXT);
        CREATE TABLE IF NOT EXISTS conversations (conversation_id TEXT PRIMARY KEY, agent_type TEXT, subject TEXT, created_at TEXT);
        CREATE TABLE IF NOT EXISTS messages (message_id TEXT PRIMARY KEY, conversation_id TEXT, role TEXT, content TEXT, citations_json TEXT, created_at TEXT);
        CREATE TABLE IF NOT EXISTS translations (source TEXT PRIMARY KEY, result TEXT);
        CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
        CREATE TABLE IF NOT EXISTS notes (note_id TEXT PRIMARY KEY, file_id TEXT, page INTEGER, selected_text TEXT, note_content TEXT, x0 REAL, y0 REAL, x1 REAL, y1 REAL, created_at TEXT);
        CREATE TABLE IF NOT EXISTS users (user_id TEXT PRIMARY KEY, username TEXT UNIQUE, password_hash TEXT, created_at TEXT);
        CREATE TABLE IF NOT EXISTS first_markdown_cache (source_hash TEXT, prompt_hash TEXT, model_name TEXT, subject TEXT, markdown_content TEXT, created_at TEXT, PRIMARY KEY(source_hash, prompt_hash, model_name, subject));
        """)
        c.executescript(GROUP_SCHEMA)
        c.execute("BEGIN IMMEDIATE")
        profile_columns = {
            row[1] for row in c.execute("PRAGMA table_info(user_profiles)")
        }
        if "bio" not in profile_columns:
            c.execute(
                "ALTER TABLE user_profiles ADD COLUMN bio TEXT NOT NULL DEFAULT ''"
            )
        if "avatar" not in profile_columns:
            c.execute("ALTER TABLE user_profiles ADD COLUMN avatar TEXT")
        columns = {row[1] for row in c.execute("PRAGMA table_info(pages)")}
        for name, ddl in {
            "words_json": "TEXT",
            "width": "REAL",
            "height": "REAL",
        }.items():
            if name not in columns:
                c.execute(f"ALTER TABLE pages ADD COLUMN {name} {ddl}")


@app.on_event("startup")
def startup():
    init_db()
    # Earlier note versions created visible PDF text-annotation icons. Keep highlights only.
    try:
        import fitz

        for annotated_path in ANNOTATED.glob("*.pdf"):
            document = fitz.open(annotated_path)
            changed = False
            for pdf_page in document:
                annotation = pdf_page.first_annot
                while annotation:
                    next_annotation = annotation.next
                    if annotation.type[1] == "Text":
                        pdf_page.delete_annot(annotation)
                        changed = True
                    annotation = next_annotation
            if changed:
                document.saveIncr()
            document.close()
    except Exception:
        pass


def score(query: str, content: str):
    tokens = set(re.findall(r"[\u4e00-\u9fff]{1,}|[A-Za-z0-9_]+", query.lower()))
    return sum(content.lower().count(t) for t in tokens if len(t) > 1)


class ChatIn(BaseModel):
    question: str
    subject: str | None = None
    conversation_id: str | None = None


class RetrievalPreviewIn(BaseModel):
    question: str
    subject: str | None = None
    global_mode: bool = False


class TranslateIn(BaseModel):
    text: str
    file_id: uuid.UUID | None = None
    page: int | None = None


@app.get("/")
def home():
    return RedirectResponse("/main", status_code=307)


@app.get("/main")
def product_page():
    return FileResponse(ROOT / "static" / "landing.html")


@app.get("/login")
def login_page():
    return FileResponse(ROOT / "static" / "login.html")


@app.get("/courses")
def courses_page():
    return FileResponse(ROOT / "static" / "courses.html")


@app.get("/profile")
def profile_page():
    return FileResponse(ROOT / "static" / "profile.html")


@app.get("/groups")
def groups_page():
    return FileResponse(ROOT / "static" / "groups.html")


@app.get("/app")
def app_page():
    return FileResponse(ROOT / "static" / "index.html")


class AuthIn(BaseModel):
    username: str
    password: str


def password_digest(password: str) -> str:
    return hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), b"course-kb-local-v1", 120000
    ).hex()


def current_model_name() -> str:
    with db() as c:
        saved = c.execute("SELECT value FROM settings WHERE key='model'").fetchone()
    return saved["value"] if saved else os.getenv("DEEPSEEK_MODEL", "deepseek-flash")


@app.post("/api/auth/register")
def register(data: AuthIn, request: Request, response: Response):
    username = data.username.strip()
    if len(username) < 2 or len(data.password) < 6:
        raise HTTPException(400, "用户名至少 2 个字符，密码至少 6 个字符")
    user_id = str(uuid.uuid4())
    try:
        with db() as c:
            c.execute(
                "INSERT INTO users VALUES (?,?,?,?)",
                (
                    user_id,
                    username,
                    password_digest(data.password),
                    datetime.now().isoformat(),
                ),
            )
            start_session(c, request, response, user_id)
    except sqlite3.IntegrityError as exc:
        raise HTTPException(409, "该用户名已存在，请直接登录") from exc
    return {"username": username, "message": "本地账号已创建"}


@app.post("/api/auth/login")
def login(data: AuthIn, request: Request, response: Response):
    with db() as c:
        user = c.execute(
            "SELECT user_id, username, password_hash FROM users WHERE username=?",
            (data.username.strip(),),
        ).fetchone()
        if not user or user["password_hash"] != password_digest(data.password):
            raise HTTPException(401, "用户名或密码不正确")
        start_session(c, request, response, user["user_id"])
    return {"username": user["username"], "message": "登录成功"}


@app.post("/api/upload")
async def upload(
    request: Request,
    file: Annotated[UploadFile, File(...)],
    subject: Annotated[str, Form(...)],
):
    if not file.filename or not file.filename.lower().endswith(".pdf"):
        raise HTTPException(400, "请上传 PDF 文件")
    file_id = str(uuid.uuid4())
    dest = PDFS / f"{file_id}.pdf"
    with dest.open("wb") as buffer:
        shutil.copyfileobj(file.file, buffer)
    chunks, entities, pages = extract_pdf(dest, file_id, subject.strip())
    with dest.open("rb") as pdf_file:
        source_hash = hashlib.file_digest(pdf_file, "sha256").hexdigest()
    with db() as c:
        user_id = session_user(c, request)
        c.execute(
            "INSERT INTO files VALUES (?,?,?,?,?,?)",
            (
                file_id,
                file.filename,
                subject.strip(),
                "text_pdf",
                str(dest),
                datetime.now().isoformat(),
            ),
        )
        c.executemany("INSERT INTO chunks VALUES (?,?,?,?,?,?)", chunks)
        c.executemany("INSERT INTO ner_entities VALUES (?,?,?,?,?,?)", entities)
        c.executemany("INSERT INTO pages VALUES (?,?,?,?,?,?)", pages)
        reward_upload(c, user_id, source_hash, len(pages))
    # Create the visible first layer immediately; the model then replaces it
    # with the enriched version once its page-by-page first reading completes.
    first_path = FIRST_MARKDOWN / f"{file_id}.md"
    first_path.write_text(
        local_first_markdown(file.filename, subject.strip(), pages), encoding="utf-8"
    )
    prompt_hash, model_name = first_markdown_prompt_fingerprint(), current_model_name()
    with db() as c:
        cached = c.execute(
            "SELECT markdown_content FROM first_markdown_cache WHERE source_hash=? AND prompt_hash=? AND model_name=? AND subject=?",
            (source_hash, prompt_hash, model_name, subject.strip()),
        ).fetchone()
    if cached:
        first_markdown, first_status = (
            cached["markdown_content"],
            "命中首次阅读缓存（未调用模型）",
        )
    else:
        first_markdown, first_status = create_first_markdown(
            file.filename, subject.strip(), pages, deepseek
        )
        if first_status == "大模型首次阅读":
            with db() as c:
                c.execute(
                    "INSERT OR REPLACE INTO first_markdown_cache VALUES (?,?,?,?,?,?)",
                    (
                        source_hash,
                        prompt_hash,
                        model_name,
                        subject.strip(),
                        first_markdown,
                        datetime.now().isoformat(),
                    ),
                )
    first_path.write_text(first_markdown, encoding="utf-8")
    retriever.invalidate()
    return {
        "file_id": file_id,
        "chunks": len(chunks),
        "entities": len(entities),
        "first_markdown_status": first_status,
        "message": "已完成首次阅读并建立本地知识库",
    }


@app.get("/api/files")
def files(request: Request):
    with db() as c:
        user_id = session_user(c, request)
        rows = c.execute(
            "SELECT f.*, COUNT(CASE WHEN o.user_id IS NULL OR o.user_id = ? "
            "THEN ch.chunk_id END) chunk_count FROM files f "
            "LEFT JOIN chunks ch ON f.file_id=ch.file_id "
            "LEFT JOIN note_owners o ON ch.chunk_id='note_' || o.note_id "
            "GROUP BY f.file_id ORDER BY upload_time DESC",
            (user_id,),
        ).fetchall()
    result = []
    for row in rows:
        item = dict(row)
        item["first_markdown_ready"] = (
            FIRST_MARKDOWN / f"{item['file_id']}.md"
        ).exists()
        item["second_markdown_ready"] = (
            second_markdown_path(item["file_id"], user_id)
        ).exists()
        result.append(item)
    return result


@app.get("/api/files/{file_id}/pdf")
def pdf(file_id: str):
    with db() as c:
        row = c.execute(
            "SELECT pdf_path FROM files WHERE file_id=?", (file_id,)
        ).fetchone()
    if not row:
        raise HTTPException(404, "文件不存在")
    return FileResponse(row["pdf_path"], media_type="application/pdf")


def second_markdown_path(file_id: str, user_id: str | None) -> Path:
    if user_id:
        personal = SECOND_MARKDOWN / user_id / f"{file_id}.md"
        if personal.is_file():
            return personal
    return SECOND_MARKDOWN / f"{file_id}.md"


@app.get("/api/files/{file_id}/markdown/{layer}")
def markdown_file(file_id: str, layer: str, request: Request):
    folders = {"first": FIRST_MARKDOWN, "second": SECOND_MARKDOWN}
    folder = folders.get(layer)
    if not folder:
        raise HTTPException(404, "未知的 Markdown 层级")
    path = folder / f"{file_id}.md"
    if layer == "second":
        with db() as c:
            path = second_markdown_path(file_id, session_user(c, request))
    if not path.exists():
        raise HTTPException(404, "该层 Markdown 尚未生成")
    return FileResponse(
        path,
        media_type="text/markdown; charset=utf-8",
        filename=path.name,
        headers={"Cache-Control": "private, no-store"},
    )


@app.get("/api/files/{file_id}/pages")
def file_pages(file_id: str, request: Request, response: Response):
    response.headers["Cache-Control"] = "private, no-store"
    with db() as c:
        rows = c.execute(
            "SELECT page, content, words_json, width, height FROM pages WHERE file_id=? ORDER BY page",
            (file_id,),
        ).fetchall()
        file_row = c.execute(
            "SELECT pdf_path FROM files WHERE file_id=?", (file_id,)
        ).fetchone()
    # Courseware imported before reader support has no page index. Build it lazily.
    if not rows and file_row:
        try:
            import fitz

            document = fitz.open(file_row["pdf_path"])
            indexed = []
            for index, pdf_page in enumerate(document):
                words = pdf_page.get_text("words")
                indexed.append(
                    (
                        file_id,
                        index + 1,
                        " ".join(word[4] for word in words),
                        json.dumps(
                            [
                                {
                                    "x0": word[0],
                                    "y0": word[1],
                                    "x1": word[2],
                                    "y1": word[3],
                                    "text": word[4],
                                }
                                for word in words
                            ],
                            ensure_ascii=False,
                        ),
                        pdf_page.rect.width,
                        pdf_page.rect.height,
                    )
                )
            document.close()
            with db() as c:
                c.executemany(
                    "INSERT OR REPLACE INTO pages VALUES (?,?,?,?,?,?)", indexed
                )
                rows = c.execute(
                    "SELECT page, content, words_json, width, height FROM pages WHERE file_id=? ORDER BY page",
                    (file_id,),
                ).fetchall()
        except Exception:
            rows = []
    if not rows:
        raise HTTPException(404, "该课件暂无可阅读文本，请重新上传后解析")
    with db() as c:
        notes = c.execute(
            "SELECT n.note_id, page, selected_text, note_content, created_at FROM notes n "
            "LEFT JOIN note_owners o USING(note_id) WHERE file_id=? "
            "AND (o.user_id IS NULL OR o.user_id=?) ORDER BY created_at",
            (file_id, session_user(c, request)),
        ).fetchall()
    notes_by_page = {}
    for note in notes:
        notes_by_page.setdefault(note["page"], []).append(dict(note))
    result = []
    for row in rows:
        data = dict(row)
        data["notes"] = notes_by_page.get(data["page"], [])
        result.append(data)
    return result


@app.get("/api/files/{file_id}/render")
def render_pdf_page(file_id: str, page: int, request: Request):
    try:
        import fitz
    except ImportError as exc:
        raise HTTPException(500, "缺少 PDF 渲染组件") from exc
    with db() as c:
        row = c.execute(
            "SELECT pdf_path FROM files WHERE file_id=?", (file_id,)
        ).fetchone()
    if not row:
        raise HTTPException(404, "文件不存在")
    with db() as c:
        highlights = c.execute(
            "SELECT x0,y0,x1,y1 FROM notes JOIN note_owners USING(note_id) "
            "WHERE file_id=? AND page=? AND user_id=?",
            (file_id, page, session_user(c, request)),
        ).fetchall()
    annotated_path = ANNOTATED / f"{file_id}.pdf"
    doc = fitz.open(annotated_path if annotated_path.exists() else row["pdf_path"])
    if page < 1 or page > len(doc):
        doc.close()
        raise HTTPException(404, "页码不存在")
    target = doc[page - 1]
    for coordinates in highlights:
        highlight = target.add_highlight_annot(fitz.Rect(*coordinates))
        if highlight is not None:
            highlight.set_colors(stroke=(1, 0.78, 0.2))
            highlight.update()
    pix = target.get_pixmap(matrix=fitz.Matrix(1.6, 1.6), alpha=False)
    png = pix.tobytes("png")
    doc.close()
    return Response(
        png, media_type="image/png", headers={"Cache-Control": "private, no-store"}
    )


class NoteIn(BaseModel):
    file_id: str
    page: int
    selected_text: str
    note_content: str
    x0: float
    y0: float
    x1: float
    y1: float


@app.post("/api/notes/transcribe")
def transcribe_note_audio(audio: Annotated[UploadFile, File(...)]):
    suffix = Path(audio.filename or "").suffix.lower()
    if suffix not in {".wav", ".mp3", ".flac", ".ogg", ".m4a", ".aac", ".webm", ".mp4"}:
        raise HTTPException(400, "请选择支持的录音文件。")

    with TemporaryDirectory() as folder:
        path = Path(folder) / f"recording{suffix}"
        limit = 100 * 1024 * 1024
        with path.open("wb") as output:
            while chunk := audio.file.read(1024 * 1024):
                limit -= len(chunk)
                if limit < 0:
                    raise HTTPException(413, "录音文件不能超过 100 MB。")
                output.write(chunk)
        try:
            text = transcribe_note_recording(path, MODEL_CACHE / "Qwen3-ASR-0.6B")
        except RuntimeError as error:
            logger.warning("Note audio transcription unavailable: %s", error)
            raise HTTPException(
                503, "录音转写失败，请检查本地 Qwen3-ASR 模型与依赖。"
            ) from error
        except Exception as error:
            logger.warning("Could not transcribe note audio (%s)", type(error).__name__)
            raise HTTPException(
                422, "无法转写这份录音，请尝试 WAV 或 MP3 文件。"
            ) from error

    if not text:
        raise HTTPException(422, "录音中未识别到文字。")
    return {"text": text}


@app.post("/api/notes")
def create_note(data: NoteIn, request: Request):
    content = data.note_content.strip()
    if not content:
        raise HTTPException(400, "笔记内容不能为空")
    with db() as c:
        file_row = c.execute(
            "SELECT file_name, pdf_path, subject FROM files WHERE file_id=?",
            (data.file_id,),
        ).fetchone()
    if not file_row:
        raise HTTPException(404, "课件不存在")
    note_id, now = str(uuid.uuid4()), datetime.now().isoformat()
    with db() as c:
        user_id = session_user(c, request)
        c.execute(
            "INSERT INTO notes VALUES (?,?,?,?,?,?,?,?,?,?)",
            (
                note_id,
                data.file_id,
                data.page,
                data.selected_text,
                content,
                data.x0,
                data.y0,
                data.x1,
                data.y1,
                now,
            ),
        )
        if user_id:
            c.execute("INSERT INTO note_owners VALUES (?,?)", (note_id, user_id))
        c.execute(
            "INSERT INTO chunks VALUES (?,?,?,?,?,?)",
            (
                f"note_{note_id}",
                data.file_id,
                data.page,
                f"【我的笔记】原文：{data.selected_text}\n笔记：{content}",
                None,
                file_row["subject"],
            ),
        )
    if not user_id:
        try:
            import fitz

            annotated_path = ANNOTATED / f"{data.file_id}.pdf"
            if not annotated_path.exists():
                shutil.copy2(file_row["pdf_path"], annotated_path)
            document = fitz.open(annotated_path)
            target = document[data.page - 1]
            rect = fitz.Rect(data.x0, data.y0, data.x1, data.y1)
            highlight = target.add_highlight_annot(rect)
            highlight.set_colors(stroke=(1, 0.78, 0.2))
            highlight.update()
            document.saveIncr()
            document.close()
        except Exception as exc:
            raise HTTPException(500, f"PDF 批注保存失败：{exc}") from exc
    note_directory = SECOND_MARKDOWN / user_id if user_id else SECOND_MARKDOWN
    note_directory.mkdir(parents=True, exist_ok=True)
    second_status = update_second_markdown(
        data.file_id,
        file_row["file_name"],
        file_row["subject"],
        db,
        deepseek,
        note_directory,
        user_id=user_id,
    )
    retriever.invalidate()
    return {
        "note_id": note_id,
        "second_markdown_status": second_status,
        "message": "笔记已同步到 PDF，并更新 second_markdown",
    }


def rewrite_rag_query(question: str) -> str | None:
    return deepseek(
        [
            {"role": "system", "content": RAG_ENGLISH_QUERY_PROMPT},
            {"role": "user", "content": question},
        ],
        max_tokens=80,
    )


def answer_group_question(question, chunks):
    try:
        model = make_deepseek_model(current_model_name(), max_tokens=800)
        if model is not None:
            return answer_from_documents(question, chunks_to_documents(chunks), model)
    except Exception as exc:
        logger.warning("Group answer unavailable (%s)", type(exc).__name__)
    return None


app.include_router(
    create_group_router(
        db,
        STORAGE / "group_materials",
        HybridRetriever(MODEL_CACHE),
        rewrite_rag_query,
        answer_group_question,
    )
)


def visible_chunks(connection, user_id, subject=None):
    sql = (
        "SELECT ch.* FROM chunks ch LEFT JOIN note_owners o "
        "ON ch.chunk_id = 'note_' || o.note_id WHERE (o.user_id IS NULL OR o.user_id=?)"
    )
    if subject:
        return connection.execute(
            sql + " AND ch.subject=?", (user_id, subject)
        ).fetchall()
    return connection.execute(sql, (user_id,)).fetchall()


def answer(data: ChatIn, request: Request, global_mode=False):
    with db() as c:
        rows = visible_chunks(
            c, session_user(c, request), None if global_mode else data.subject
        )
    ranked, retrieval_mode = retrieve_for_chat(
        retriever, data.question, rows, rewrite_rag_query
    )
    documents = chunks_to_documents(ranked)
    citations = citations_from_documents(documents)
    if documents:
        summary = None
        try:
            model = make_deepseek_model(current_model_name(), max_tokens=800)
            if model is not None:
                summary = answer_from_documents(data.question, documents, model)
        except Exception as exc:
            logger.warning(
                "RAG generation unavailable (%s); using evidence fallback",
                type(exc).__name__,
            )
        if not summary:
            summary = "根据已检索到的课程资料，" + " ".join(
                f"《{doc.metadata['subject']}》第{doc.metadata['page']}页提到：{doc.page_content[:120]}"
                for doc in documents[:2]
            )
    else:
        summary = "DeepSeek 已连接，但在已导入的课件中没有检索到与该问题相关的内容。为避免脱离课件编造答案，系统不会直接生成回答；请换一个课件中的知识点，或上传相关资料。"
    with db() as c:
        conv = data.conversation_id or str(uuid.uuid4())
        if not data.conversation_id:
            c.execute(
                "INSERT INTO conversations VALUES (?,?,?,?)",
                (
                    conv,
                    "master_agent" if global_mode else "subject_agent",
                    None if global_mode else data.subject,
                    datetime.now().isoformat(),
                ),
            )
        now = datetime.now().isoformat()
        c.execute(
            "INSERT INTO messages VALUES (?,?,?,?,?,?)",
            (str(uuid.uuid4()), conv, "user", data.question, "[]", now),
        )
        c.execute(
            "INSERT INTO messages VALUES (?,?,?,?,?,?)",
            (
                str(uuid.uuid4()),
                conv,
                "assistant",
                summary,
                json.dumps(citations, ensure_ascii=False),
                now,
            ),
        )
    return {
        "answer": summary,
        "citations": citations,
        "conversation_id": conv,
        "agent": (
            "总控Agent（跨科目）"
            if global_mode
            else f"{data.subject or '当前'}科目Agent"
        ),
        "retrieval_mode": retrieval_mode,
    }


@app.post("/api/chat")
def chat(data: ChatIn, request: Request):
    return answer(data, request)


@app.post("/api/chat/global")
def global_chat(data: ChatIn, request: Request):
    return answer(data, request, True)


@app.post("/api/retrieval/preview")
def retrieval_preview(data: RetrievalPreviewIn, request: Request):
    """Run local retrieval only; this endpoint never invokes an external LLM."""
    with db() as c:
        rows = visible_chunks(
            c, session_user(c, request), None if data.global_mode else data.subject
        )
    evidence, mode = retriever.retrieve(
        data.question, rows, candidate_k=20, evidence_k=5
    )
    return {
        "retrieval_mode": mode,
        "evidence": [
            {
                "rank": rank,
                "chunk_id": item.chunk_id,
                "subject": item.subject,
                "page": item.page,
                "snippet": item.content[:360],
                "bm25_rank": item.bm25_rank,
                "vector_rank": item.vector_rank,
                "rrf_score": item.rrf_score,
            }
            for rank, item in enumerate(evidence, start=1)
        ],
    }


@app.get("/api/retrieval/diagnostics")
def retrieval_diagnostics():
    """Expose local-index state without sending any course data to a cloud model."""
    return retriever.diagnostics()


@app.get("/api/get_ner_highlights")
def highlights(file_id: str, page: int):
    with db() as c:
        rows = c.execute(
            "SELECT * FROM ner_entities WHERE file_id=? AND page=?", (file_id, page)
        ).fetchall()
    return [dict(r) for r in rows]


@app.post("/api/translate")
def translate(data: TranslateIn, request: Request):
    source = data.text.strip()
    if data.file_id is not None:
        if data.page is None or data.page < 1:
            raise HTTPException(422, "请提供有效的 PDF 页码")
        file_id = str(data.file_id)
        with db() as c:
            user_id = session_user(c, request)
            context = c.execute(
                "SELECT f.file_name, f.subject, p.content FROM files f "
                "JOIN pages p ON p.file_id = f.file_id "
                "WHERE f.file_id = ? AND p.page = ?",
                (file_id, data.page),
            ).fetchone()
        if context is None:
            raise HTTPException(404, "找不到指定课件页面")
        result, cached = translate_selection(
            source,
            context["file_name"],
            context["subject"],
            data.page,
            context["content"],
            FIRST_MARKDOWN / f"{file_id}.md",
            second_markdown_path(file_id, user_id),
            STORAGE / "translation_cache" / file_id,
            current_model_name(),
            deepseek,
        )
        return {"translation": result, "cached": cached}

    with db() as c:
        old = c.execute(
            "SELECT result FROM translations WHERE source=?", (source,)
        ).fetchone()
        if old:
            return {"translation": old["result"], "cached": True}
        result = translate_text(source, deepseek)
        c.execute("INSERT INTO translations VALUES (?,?)", (source, result))
    return {"translation": result, "cached": False}


@app.post("/api/screenshot_qa")
async def screenshot_qa(
    image: Annotated[UploadFile, File(...)],
    question: Annotated[str, Form()] = DEFAULT_SCREENSHOT_QUESTION,
):
    suffix = Path(image.filename or "capture.png").suffix or ".png"
    path = STORAGE / "screenshots" / f"{uuid.uuid4()}{suffix}"
    with path.open("wb") as f:
        shutil.copyfileobj(image.file, f)
    mime = image.content_type or "image/png"
    image_data = f"data:{mime};base64," + base64.b64encode(path.read_bytes()).decode(
        "ascii"
    )
    response = deepseek(
        [
            {
                "role": "system",
                "content": SCREENSHOT_SYSTEM_PROMPT,
            },
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": question},
                    {"type": "image_url", "image_url": {"url": image_data}},
                ],
            },
        ],
        800,
    )
    return {
        "answer": response or "截图已保存，但模型暂未返回结果。请检查模型设置与网络。",
        "image_path": str(path.name),
    }


class SettingsIn(BaseModel):
    model: str


@app.get("/api/settings")
def get_settings():
    with db() as c:
        row = c.execute("SELECT value FROM settings WHERE key='model'").fetchone()
    return {
        "model": row["value"] if row else os.getenv("DEEPSEEK_MODEL", "deepseek-flash"),
        "models": ["deepseek-flash", "deepseek-v4-pro"],
        "api_connected": bool(os.getenv("DEEPSEEK_API_KEY")),
    }


@app.put("/api/settings")
def update_settings(data: SettingsIn):
    if data.model not in {"deepseek-flash", "deepseek-v4-pro"}:
        raise HTTPException(400, "不支持的模型")
    with db() as c:
        c.execute("INSERT OR REPLACE INTO settings VALUES ('model',?)", (data.model,))
    return {"model": data.model, "message": "模型设置已保存"}


@app.get("/api/conversations")
def conversations():
    with db() as c:
        rows = c.execute(
            "SELECT * FROM conversations ORDER BY created_at DESC"
        ).fetchall()
    return [dict(r) for r in rows]


@app.get("/api/chunks")
def chunk(chunk_id: str, request: Request):
    with db() as c:
        row = c.execute(
            "SELECT ch.* FROM chunks ch LEFT JOIN note_owners o "
            "ON ch.chunk_id='note_' || o.note_id WHERE ch.chunk_id=? "
            "AND (o.user_id IS NULL OR o.user_id=?)",
            (chunk_id, session_user(c, request)),
        ).fetchone()
    if not row:
        raise HTTPException(404, "引用不存在")
    return dict(row)
