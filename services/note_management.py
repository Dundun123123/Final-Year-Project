"""Manage a learner's PDF notes and refresh their searchable copy."""

from contextlib import closing
from datetime import datetime

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel

from services.group_access import session_user


class NoteUpdate(BaseModel):
    note_content: str


def create_note_management_router(
    db, second_markdown, update_markdown, deepseek, retriever
):
    router = APIRouter(prefix="/api/notes")

    def refresh(file_id, file_row, user_id):
        directory = second_markdown / user_id
        directory.mkdir(parents=True, exist_ok=True)
        update_markdown(
            file_id,
            file_row["file_name"],
            file_row["subject"],
            db,
            deepseek,
            directory,
            user_id=user_id,
        )
        retriever.invalidate()

    def owned_note(connection, note_id, user_id):
        row = connection.execute(
            "SELECT n.*, f.file_name, f.subject FROM notes n "
            "JOIN note_owners o USING(note_id) JOIN files f USING(file_id) "
            "WHERE n.note_id=? AND o.user_id=?",
            (note_id, user_id),
        ).fetchone()
        if row is None:
            raise HTTPException(404, "笔记不存在或不属于当前账号")
        return row

    @router.get("")
    def list_notes(request: Request, file_id: str):
        with closing(db()) as connection:
            user_id = session_user(connection, request)
            if not user_id:
                raise HTTPException(401, "请先登录后管理笔记")
            rows = connection.execute(
                "SELECT n.note_id, n.file_id, n.page, n.selected_text, "
                "n.note_content, n.created_at FROM notes n "
                "JOIN note_owners o USING(note_id) "
                "WHERE o.user_id=? AND n.file_id=? ORDER BY n.page, n.created_at",
                (user_id, file_id),
            ).fetchall()
            return [dict(row) for row in rows]

    @router.put("/{note_id}")
    def edit_note(note_id: str, data: NoteUpdate, request: Request):
        content = data.note_content.strip()
        if not content:
            raise HTTPException(400, "笔记内容不能为空")
        if len(content) > 20000:
            raise HTTPException(400, "笔记内容不能超过 20000 字")
        with closing(db()) as connection, connection:
            user_id = session_user(connection, request)
            if not user_id:
                raise HTTPException(401, "请先登录后管理笔记")
            note = owned_note(connection, note_id, user_id)
            connection.execute(
                "UPDATE notes SET note_content=? WHERE note_id=?",
                (content, note_id),
            )
            connection.execute(
                "UPDATE chunks SET content=? WHERE chunk_id=?",
                (
                    f"【我的笔记】原文：{note['selected_text']}\n笔记：{content}",
                    f"note_{note_id}",
                ),
            )
        refresh(note["file_id"], note, user_id)
        return {
            "note_id": note_id,
            "note_content": content,
            "updated_at": datetime.now().isoformat(),
        }

    @router.delete("/{note_id}")
    def delete_note(note_id: str, request: Request):
        with closing(db()) as connection, connection:
            user_id = session_user(connection, request)
            if not user_id:
                raise HTTPException(401, "请先登录后管理笔记")
            note = owned_note(connection, note_id, user_id)
            connection.execute(
                "DELETE FROM chunks WHERE chunk_id=?", (f"note_{note_id}",)
            )
            connection.execute("DELETE FROM note_owners WHERE note_id=?", (note_id,))
            connection.execute("DELETE FROM notes WHERE note_id=?", (note_id,))
        refresh(note["file_id"], note, user_id)
        return {"deleted": True, "note_id": note_id}

    return router
