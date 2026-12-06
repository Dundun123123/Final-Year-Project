"""Persist page-aligned classroom transcripts as ordinary personal notes."""

from contextlib import closing
from datetime import datetime
from uuid import NAMESPACE_URL, UUID, uuid5

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from services.group_access import require_user


class RecordedPage(BaseModel):
    file_id: str
    page: int = Field(ge=1)
    content: str = Field(min_length=1, max_length=20000)


class ClassroomNotes(BaseModel):
    session_id: UUID
    pages: list[RecordedPage] = Field(min_length=1, max_length=500)


def create_classroom_router(db, directory, update_markdown, llm, retriever):
    router = APIRouter(prefix="/api/classroom")

    @router.post("/save")
    def save(data: ClassroomNotes, request: Request):
        files = {}
        seen = set()
        with closing(db()) as c, c:
            c.execute("BEGIN IMMEDIATE")
            user = require_user(c, request)
            for page in data.pages:
                key = (page.file_id, page.page)
                if key in seen or not page.content.strip():
                    raise HTTPException(400, "每页只能保存一份有效课堂记录")
                seen.add(key)
                row = c.execute(
                    "SELECT f.file_name,f.subject FROM files f JOIN pages p USING(file_id) WHERE f.file_id=? AND p.page=?",
                    key,
                ).fetchone()
                if row is None:
                    raise HTTPException(404, "课件页不存在")
                files[page.file_id] = row
                note_id = str(
                    uuid5(
                        NAMESPACE_URL,
                        f"classroom:{user}:{data.session_id}:{page.file_id}:{page.page}",
                    )
                )
                if c.execute(
                    "SELECT 1 FROM notes WHERE note_id=?", (note_id,)
                ).fetchone():
                    continue
                content = page.content.strip()
                c.execute(
                    "INSERT INTO notes VALUES (?,?,?,?,?,?,?,?,?,?)",
                    (
                        note_id,
                        page.file_id,
                        page.page,
                        "课堂录音",
                        content,
                        None,
                        None,
                        None,
                        None,
                        datetime.now().isoformat(),
                    ),
                )
                c.execute("INSERT INTO note_owners VALUES (?,?)", (note_id, user))
                c.execute(
                    "INSERT INTO chunks VALUES (?,?,?,?,?,?)",
                    (
                        f"note_{note_id}",
                        page.file_id,
                        page.page,
                        f"【课堂录音笔记】\n{content}",
                        None,
                        row["subject"],
                    ),
                )
        retriever.invalidate()
        target = directory / user
        target.mkdir(parents=True, exist_ok=True)
        for file_id, row in files.items():
            update_markdown(
                file_id, row["file_name"], row["subject"], db, llm, target, user_id=user
            )
        return {"saved_pages": len(seen)}

    return router
