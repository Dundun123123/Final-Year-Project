"""Explicitly published, immutable collections of personal PDF notes."""

from contextlib import closing, contextmanager
from datetime import UTC, datetime
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, Field

from services.credits import (
    credit_balance,
    record_credit,
    reward_download,
    reward_like,
    reward_shared_page,
)
from services.group_access import require_user

SCHEMA = """
CREATE TABLE IF NOT EXISTS community_books (
    book_id TEXT PRIMARY KEY, author_id TEXT NOT NULL, group_id TEXT NOT NULL,
    title TEXT NOT NULL, subject TEXT NOT NULL, price INTEGER NOT NULL,
    created_at TEXT NOT NULL, withdrawn INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS community_pages (
    book_id TEXT NOT NULL, position INTEGER NOT NULL, source_page INTEGER NOT NULL,
    content TEXT NOT NULL, PRIMARY KEY(book_id, position)
);
CREATE TABLE IF NOT EXISTS community_moderation (book_id TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS community_unlocks (
    book_id TEXT NOT NULL, user_id TEXT NOT NULL, PRIMARY KEY(book_id,user_id)
);
CREATE TABLE IF NOT EXISTS community_likes (
    book_id TEXT NOT NULL, user_id TEXT NOT NULL, PRIMARY KEY(book_id,user_id)
);
"""


class PublishBook(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    group_id: str = ""
    note_ids: list[str] = Field(min_length=1, max_length=200)
    price: int = Field(ge=1, le=10000)


def create_community_router(db):
    router = APIRouter(prefix="/api/community")

    @contextmanager
    def access(request, write=False):
        with closing(db()) as c, c:
            c.execute("BEGIN IMMEDIATE" if write else "BEGIN")
            yield c, require_user(c, request)

    def book(c, book_id):
        row = c.execute(
            "SELECT * FROM community_books b WHERE book_id=? AND withdrawn=0 "
            "AND NOT EXISTS(SELECT 1 FROM community_moderation m WHERE m.book_id=b.book_id)",
            (book_id,),
        ).fetchone()
        if not row:
            raise HTTPException(404, "Note collection unavailable")
        return row

    def allowed(c, row, user):
        return (
            row["author_id"] == user
            or bool(
                c.execute(
                    "SELECT 1 FROM group_members WHERE group_id=? AND user_id=?",
                    (row["group_id"], user),
                ).fetchone()
            )
            or bool(
                c.execute(
                    "SELECT 1 FROM community_unlocks WHERE book_id=? AND user_id=?",
                    (row["book_id"], user),
                ).fetchone()
            )
        )

    @router.get("/books")
    def list_books(request: Request):
        with access(request) as (c, user):
            rows = c.execute("""SELECT b.*, COALESCE(p.display_name,u.username) author,
                g.university, g.major, g.name group_name,
                (SELECT COUNT(*) FROM community_pages x WHERE x.book_id=b.book_id) page_count,
                (SELECT COUNT(*) FROM community_likes x WHERE x.book_id=b.book_id) likes,
                (SELECT content FROM community_pages x WHERE x.book_id=b.book_id AND position=1) cover
                FROM community_books b JOIN users u ON u.user_id=b.author_id
                LEFT JOIN user_profiles p ON p.user_id=b.author_id LEFT JOIN course_groups g USING(group_id)
                WHERE b.withdrawn=0 AND NOT EXISTS(SELECT 1 FROM community_moderation m WHERE m.book_id=b.book_id)
                ORDER BY b.created_at DESC""").fetchall()
            return [
                {
                    **dict(r),
                    "cover": (r["cover"] or "")[:180],
                    "full_access": allowed(c, r, user) or r["page_count"] <= 5,
                    "mine": r["author_id"] == user,
                    "liked": bool(
                        c.execute(
                            "SELECT 1 FROM community_likes WHERE book_id=? AND user_id=?",
                            (r["book_id"], user),
                        ).fetchone()
                    ),
                }
                for r in rows
            ]

    @router.get("/publish-options")
    def options(request: Request):
        with access(request) as (c, user):
            groups = c.execute(
                "SELECT g.group_id,g.name,g.course FROM course_groups g JOIN group_members m USING(group_id) WHERE m.user_id=? ORDER BY g.name",
                (user,),
            ).fetchall()
            notes = c.execute(
                "SELECT n.note_id,n.file_id,n.page,n.note_content,f.file_name,f.subject FROM notes n JOIN note_owners o USING(note_id) JOIN files f USING(file_id) WHERE o.user_id=? ORDER BY f.file_name,n.page,n.created_at",
                (user,),
            ).fetchall()
            return {
                "groups": [dict(g) for g in groups],
                "notes": [dict(n) for n in notes],
            }

    @router.post("/books", status_code=201)
    def publish(data: PublishBook, request: Request):
        with access(request, True) as (c, user):
            group = c.execute(
                "SELECT g.* FROM course_groups g JOIN group_members m USING(group_id) WHERE g.group_id=? AND m.user_id=?",
                (data.group_id, user),
            ).fetchone()
            if data.group_id and not group:
                raise HTTPException(403, "Join the course group first")
            ids = list(dict.fromkeys(data.note_ids))
            sql = ",".join("?" for _ in ids)
            notes = c.execute(
                f"SELECT n.*,f.subject FROM notes n JOIN note_owners o USING(note_id) JOIN files f USING(file_id) WHERE o.user_id=? AND n.note_id IN ({sql}) ORDER BY n.page,n.created_at",
                (user, *ids),
            ).fetchall()
            if (
                len(notes) != len(ids)
                or len({n["file_id"] for n in notes}) != 1
                or (group and any(n["subject"] != group["course"] for n in notes))
            ):
                raise HTTPException(
                    400,
                    "Choose your own notes from one PDF, and select a matching group if needed",
                )
            if not data.title.strip():
                raise HTTPException(400, "Enter a title")
            key = str(uuid4())
            c.execute(
                "INSERT INTO community_books VALUES (?,?,?,?,?,?,?,0)",
                (
                    key,
                    user,
                    data.group_id,
                    data.title.strip(),
                    notes[0]["subject"],
                    data.price,
                    datetime.now(UTC).isoformat(),
                ),
            )
            pages = {}
            for n in notes:
                pages.setdefault(n["page"], []).append(n["note_content"])
                reward_shared_page(c, user, n["file_id"], n["page"])
            for pos, (source, contents) in enumerate(pages.items(), 1):
                c.execute(
                    "INSERT INTO community_pages VALUES (?,?,?,?)",
                    (key, pos, source, "\n\n".join(contents)),
                )
            return {"book_id": key, "page_count": len(pages)}

    @router.get("/books/{book_id}")
    def read(book_id: str, request: Request):
        with access(request) as (c, user):
            row = book(c, book_id)
            total = c.execute(
                "SELECT COUNT(*) FROM community_pages WHERE book_id=?", (book_id,)
            ).fetchone()[0]
            full = allowed(c, row, user) or total <= 5
            pages = c.execute(
                "SELECT position,source_page,content FROM community_pages WHERE book_id=? AND (? OR position<=5) ORDER BY position",
                (book_id, full),
            ).fetchall()
            return {
                "title": row["title"],
                "page_count": total,
                "pages": [dict(p) for p in pages],
                "full_access": full,
                "price": row["price"],
                "balance": credit_balance(c, user),
            }

    @router.post("/books/{book_id}/download")
    def download(book_id: str, request: Request):
        with access(request, True) as (c, user):
            row = book(c, book_id)
            pages = c.execute(
                "SELECT source_page,content FROM community_pages WHERE book_id=? ORDER BY position",
                (book_id,),
            ).fetchall()
            if len(pages) > 5 and not allowed(c, row, user):
                raise HTTPException(403, "Unlock all pages before downloading")
            contents = (
                row["title"]
                + "\n\n"
                + "\n\n".join(
                    f"Source page {page['source_page']}\n{page['content']}"
                    for page in pages
                )
            )
            earned = (
                0
                if row["author_id"] == user
                else reward_download(c, user, book_id, len(pages))
            )
        return Response(
            contents,
            media_type="text/plain",
            headers={
                "Content-Disposition": "attachment; filename=notes.txt",
                "Cache-Control": "private, no-store",
                "X-Credits-Earned": str(earned),
            },
        )

    @router.post("/books/{book_id}/unlock")
    def unlock(book_id: str, request: Request):
        with access(request, True) as (c, user):
            row = book(c, book_id)
            count = c.execute(
                "SELECT COUNT(*) FROM community_pages WHERE book_id=?", (book_id,)
            ).fetchone()[0]
            if count > 5 and not allowed(c, row, user):
                if credit_balance(c, user) < row["price"]:
                    raise HTTPException(400, "Insufficient credits")
                record_credit(c, user, -row["price"], "community_unlock", book_id)
                c.execute("INSERT INTO community_unlocks VALUES (?,?)", (book_id, user))
            return {"balance": credit_balance(c, user)}

    @router.post("/books/{book_id}/like")
    def like(book_id: str, request: Request):
        with access(request, True) as (c, user):
            row = book(c, book_id)
            if row["author_id"] != user:
                c.execute(
                    "INSERT OR IGNORE INTO community_likes VALUES (?,?)",
                    (book_id, user),
                )
                reward_like(c, row["author_id"], "community", book_id, user)
            return {"liked": True}

    @router.delete("/books/{book_id}")
    def withdraw(book_id: str, request: Request):
        with access(request, True) as (c, user):
            row = book(c, book_id)
            if row["author_id"] != user:
                raise HTTPException(403, "Only the author can withdraw")
            c.execute(
                "UPDATE community_books SET withdrawn=1 WHERE book_id=?", (book_id,)
            )
            return {"withdrawn": True}

    return router
