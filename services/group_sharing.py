"""Membership-scoped course sharing and transactional learning credits."""

import base64
import binascii
import hashlib
import secrets
import struct
from contextlib import closing, contextmanager
from datetime import UTC, datetime
from pathlib import Path
from typing import Annotated
from uuid import UUID, uuid4

from fastapi import APIRouter, File, HTTPException, Request, Response, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from services.admin import is_site_admin
from services.credits import (
    credit_balance,
    credit_details,
    record_credit,
    reward_like,
    reward_shared_page,
    reward_upload,
)
from services.group_access import end_session, require_user
from services.hybrid_retrieval import retrieve_for_chat
from services.pdf_extractor import extract_pdf

DEMO_ORDER_CREDITS = 10
MAX_SNAPSHOT_PRICE = 20
MAX_PDF_BYTES = 50 * 1024 * 1024


class GroupDetails(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    course: str = Field(min_length=1, max_length=80)
    university: str = Field(default="", max_length=120)
    major: str = Field(default="", max_length=120)


class JoinGroupIn(BaseModel):
    token: str = Field(min_length=20, max_length=200)


class MemberIn(BaseModel):
    username: str = Field(min_length=2, max_length=120)


class SnapshotIn(BaseModel):
    group_id: str
    price: int = Field(default=0, ge=0, le=MAX_SNAPSHOT_PRICE)


class DemoOrderIn(BaseModel):
    order_id: UUID


class ProfileIn(BaseModel):
    display_name: str = Field(min_length=1, max_length=80)
    bio: str | None = Field(default=None, max_length=240)
    avatar: str | None = Field(default=None, max_length=150000)


def _validate_avatar(avatar: str):
    prefix = "data:image/png;base64,"
    if not avatar.startswith(prefix):
        raise HTTPException(422, "Choose a PNG avatar.")
    try:
        image = base64.b64decode(avatar[len(prefix) :], validate=True)
        width, height = struct.unpack(">II", image[16:24])
        if image[:16] != b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR" or (width, height) != (
            160,
            160,
        ):
            raise ValueError("Unexpected PNG header")
        import fitz

        fitz.Pixmap(image)
    except (ValueError, RuntimeError, binascii.Error, struct.error) as error:
        raise HTTPException(422, "This avatar image could not be read.") from error


class GroupSearchIn(BaseModel):
    question: str = Field(min_length=1, max_length=1000)


def _now() -> str:
    return datetime.now(UTC).isoformat()


def _membership(connection, group_id, user_id, *, admin=False):
    row = connection.execute(
        "SELECT g.*, m.role FROM course_groups g JOIN group_members m USING(group_id) "
        "WHERE group_id = ? AND m.user_id = ?",
        (group_id, user_id),
    ).fetchone()
    if row is None or (admin and row["role"] != "admin"):
        raise HTTPException(
            403, "You do not have permission to perform this action in this group."
        )
    return row


def _snapshot(connection, snapshot_id, user_id):
    row = connection.execute(
        "SELECT s.*, u.username AS author FROM group_snapshots s "
        "JOIN users u ON u.user_id = s.author_id "
        "WHERE snapshot_id = ? AND withdrawn = 0",
        (snapshot_id,),
    ).fetchone()
    if row is None:
        raise HTTPException(404, "This shared note was withdrawn or does not exist.")
    _membership(connection, row["group_id"], user_id)
    return row


def _can_open(connection, snapshot, user_id):
    return (
        snapshot["price"] == 0
        or snapshot["author_id"] == user_id
        or connection.execute(
            "SELECT 1 FROM snapshot_unlocks WHERE snapshot_id = ? AND user_id = ?",
            (snapshot["snapshot_id"], user_id),
        ).fetchone()
        is not None
    )


def _details(data):
    name, course = data.name.strip(), data.course.strip()
    university, major = data.university.strip(), data.major.strip()
    if not all((name, university, major, course)):
        raise HTTPException(422, "Enter a group name, university, major, and course.")
    return name, course, university, major


def _eligible_chunks(connection, group_id, user_id, course):
    materials = connection.execute(
        "SELECT c.chunk_id, c.file_id, c.page, c.content, ? AS subject "
        "FROM group_material_chunks c JOIN group_materials m ON m.source_id = c.file_id "
        "WHERE m.group_id = ? AND m.active = 1",
        (course, group_id),
    ).fetchall()
    notes = connection.execute(
        "SELECT s.snapshot_id AS chunk_id, s.snapshot_id AS file_id, s.page, "
        "s.selected_text || char(10) || s.note_content AS content, s.course AS subject "
        "FROM group_snapshots s WHERE s.group_id = ? AND s.withdrawn = 0 "
        "AND (s.price = 0 OR s.author_id = ? OR EXISTS (SELECT 1 FROM snapshot_unlocks u "
        "WHERE u.snapshot_id = s.snapshot_id AND u.user_id = ?))",
        (group_id, user_id, user_id),
    ).fetchall()
    return materials + notes


def create_group_router(
    db, storage: Path, retriever, rewrite_query, generate_answer
) -> APIRouter:
    router = APIRouter(prefix="/api")

    @contextmanager
    def access(request: Request, *, write=False):
        with closing(db()) as connection, connection:
            connection.execute("BEGIN IMMEDIATE" if write else "BEGIN")
            yield connection, require_user(connection, request)

    @router.get("/credits")
    def credits(request: Request, response: Response):
        response.headers["Cache-Control"] = "private, no-store"
        with access(request) as (c, user_id):
            return credit_details(c, user_id)

    @router.get("/profile")
    def profile(request: Request, response: Response, summary: bool = False):
        response.headers["Cache-Control"] = "private, no-store"
        with access(request) as (c, user_id):
            identity = c.execute(
                "SELECT username, COALESCE(display_name, username) AS display_name, users.created_at, "
                "COALESCE(bio, '') AS bio, avatar "
                "FROM users LEFT JOIN user_profiles USING(user_id) WHERE user_id = ?",
                (user_id,),
            ).fetchone()
            if summary:
                return {
                    "display_name": identity["display_name"],
                    "avatar": identity["avatar"],
                }
            notes_saved = c.execute(
                "SELECT COUNT(*) FROM notes JOIN note_owners USING(note_id) WHERE user_id=?",
                (user_id,),
            ).fetchone()[0]
            shared = c.execute(
                "SELECT s.group_id, s.file_name, s.page, s.created_at, g.name AS group_name "
                "FROM group_snapshots s JOIN course_groups g USING(group_id) "
                "JOIN group_members m ON m.group_id=s.group_id AND m.user_id=s.author_id "
                "WHERE s.author_id=? AND s.withdrawn=0 ORDER BY s.created_at DESC LIMIT 5",
                (user_id,),
            ).fetchall()
            memberships = c.execute(
                "SELECT g.group_id, g.name, g.course, m.role FROM course_groups g "
                "JOIN group_members m USING(group_id) WHERE m.user_id=? ORDER BY g.name",
                (user_id,),
            ).fetchall()
            return {
                **dict(identity),
                "groups": [dict(group) for group in memberships],
                "credits": credit_details(c, user_id),
                "site_admin": is_site_admin(c, user_id),
                "notes_saved": notes_saved,
                "recent_shared_notes": [dict(note) for note in shared],
            }

    @router.put("/profile")
    def update_profile(data: ProfileIn, request: Request):
        name = data.display_name.strip()
        if not name:
            raise HTTPException(422, "Enter a display name.")
        if data.avatar is not None:
            _validate_avatar(data.avatar)
        with access(request, write=True) as (c, user_id):
            previous = c.execute(
                "SELECT bio, avatar FROM user_profiles WHERE user_id=?", (user_id,)
            ).fetchone()
            bio = (
                data.bio.strip()
                if data.bio is not None
                else (previous["bio"] if previous else "")
            )
            avatar = data.avatar
            if "avatar" not in data.model_fields_set and previous:
                avatar = previous["avatar"]
            c.execute(
                "INSERT INTO user_profiles (user_id, display_name, bio, avatar) VALUES (?,?,?,?) "
                "ON CONFLICT(user_id) DO UPDATE SET display_name=excluded.display_name, "
                "bio=excluded.bio, avatar=excluded.avatar",
                (user_id, name, bio, avatar),
            )
        return {"display_name": name, "bio": bio, "avatar": avatar}

    @router.post("/auth/logout")
    def logout(request: Request, response: Response):
        with closing(db()) as c, c:
            end_session(c, request, response)
        return {"signed_out": True}

    @router.post("/credits/demo-orders")
    def demo_order(data: DemoOrderIn, request: Request):
        with access(request, write=True) as (c, user_id):
            claimed = (
                c.execute(
                    "SELECT 1 FROM credit_ledger WHERE user_id=? AND activity='demo_order' LIMIT 1",
                    (user_id,),
                ).fetchone()
                is not None
            )
            if not claimed:
                record_credit(c, user_id, DEMO_ORDER_CREDITS, "demo_order", "starter")
            return {"balance": credit_balance(c, user_id), "granted": not claimed}

    @router.get("/groups")
    def groups(request: Request):
        with access(request) as (c, user_id):
            rows = c.execute(
                "SELECT g.*, m.role FROM course_groups g JOIN group_members m USING(group_id) "
                "WHERE m.user_id = ? ORDER BY g.name, g.group_id",
                (user_id,),
            ).fetchall()
            return [dict(row) for row in rows]

    @router.post("/groups", status_code=201)
    def create_group(data: GroupDetails, request: Request):
        name, course, university, major = _details(data)
        group_id = str(uuid4())
        with access(request, write=True) as (c, user_id):
            c.execute(
                "INSERT INTO course_groups (group_id, name, course, university, major) "
                "VALUES (?,?,?,?,?)",
                (group_id, name, course, university, major),
            )
            c.execute(
                "INSERT INTO group_members VALUES (?,?,'admin')", (group_id, user_id)
            )
        return {"group_id": group_id}

    @router.put("/groups/{group_id}")
    def update_group(group_id: str, data: GroupDetails, request: Request):
        name, course, university, major = _details(data)
        with access(request, write=True) as (c, user_id):
            _membership(c, group_id, user_id, admin=True)
            c.execute(
                "UPDATE course_groups SET name=?, course=?, university=?, major=? "
                "WHERE group_id=?",
                (name, course, university, major, group_id),
            )
        return {"updated": True}

    @router.post("/groups/{group_id}/invite")
    def create_invite(group_id: str, request: Request):
        token = secrets.token_urlsafe(32)
        digest = hashlib.sha256(token.encode()).hexdigest()
        with access(request, write=True) as (c, user_id):
            _membership(c, group_id, user_id, admin=True)
            c.execute(
                "INSERT INTO group_invites (group_id, token_hash, created_at) "
                "VALUES (?,?,?) ON CONFLICT(group_id) DO UPDATE SET "
                "token_hash=excluded.token_hash, created_at=excluded.created_at",
                (group_id, digest, _now()),
            )
        return {"token": token}

    @router.post("/groups/join")
    def join_group(data: JoinGroupIn, request: Request):
        digest = hashlib.sha256(data.token.encode()).hexdigest()
        with access(request, write=True) as (c, user_id):
            group = c.execute(
                "SELECT g.group_id FROM course_groups g JOIN group_invites i "
                "USING(group_id) WHERE i.token_hash=?",
                (digest,),
            ).fetchone()
            if group is None:
                raise HTTPException(404, "This invitation link is no longer valid.")
            c.execute(
                "INSERT OR IGNORE INTO group_members VALUES (?,?,'member')",
                (group["group_id"], user_id),
            )
            return {"group_id": group["group_id"]}

    @router.post("/groups/{group_id}/members")
    def add_member(group_id: str, data: MemberIn, request: Request):
        with access(request, write=True) as (c, user_id):
            _membership(c, group_id, user_id, admin=True)
            member = c.execute(
                "SELECT user_id FROM users WHERE username = ?", (data.username.strip(),)
            ).fetchone()
            if member is None:
                raise HTTPException(404, "No local account matches that username.")
            c.execute(
                "INSERT OR IGNORE INTO group_members VALUES (?,?,'member')",
                (group_id, member["user_id"]),
            )
        return {"added": True}

    @router.delete("/groups/{group_id}/members/{member_id}")
    def remove_member(group_id: str, member_id: str, request: Request):
        with access(request, write=True) as (c, user_id):
            _membership(c, group_id, user_id, admin=True)
            removed = c.execute(
                "DELETE FROM group_members WHERE group_id=? AND user_id=? AND role='member'",
                (group_id, member_id),
            )
            if not removed.rowcount:
                raise HTTPException(404, "This member cannot be removed.")
        return {"removed": True}

    @router.get("/groups/{group_id}")
    def group_details(group_id: str, request: Request, response: Response):
        response.headers["Cache-Control"] = "private, no-store"
        with access(request) as (c, user_id):
            group = _membership(c, group_id, user_id)
            notes = c.execute(
                "SELECT s.snapshot_id, s.author_id, u.username AS author, s.course, "
                "s.version, s.file_name, s.page, s.price, s.created_at, "
                "(SELECT COUNT(*) FROM snapshot_likes l WHERE l.snapshot_id = s.snapshot_id) AS likes, "
                "EXISTS (SELECT 1 FROM snapshot_likes l WHERE l.snapshot_id = s.snapshot_id "
                "AND l.user_id = ?) AS liked, "
                "(s.price = 0 OR s.author_id = ? OR EXISTS "
                "(SELECT 1 FROM snapshot_unlocks x WHERE x.snapshot_id = s.snapshot_id "
                "AND x.user_id = ?)) AS accessible "
                "FROM group_snapshots s JOIN users u ON u.user_id = s.author_id "
                "WHERE s.group_id = ? AND s.withdrawn = 0 ORDER BY s.created_at DESC",
                (user_id, user_id, user_id, group_id),
            ).fetchall()
            materials = c.execute(
                "SELECT m.source_id, m.file_name, m.version, o.user_id AS owner_id, "
                "(SELECT COUNT(*) FROM credit_likes l WHERE l.item_type='pdf' "
                "AND l.item_id=m.family_id AND l.owner_id=o.user_id) AS likes, "
                "EXISTS (SELECT 1 FROM credit_likes l WHERE l.item_type='pdf' "
                "AND l.item_id=m.family_id AND l.owner_id=o.user_id AND l.liker_id=?) AS liked "
                "FROM group_materials m LEFT JOIN group_material_owners o USING(source_id) "
                "WHERE group_id = ? AND active = 1 ORDER BY file_name",
                (user_id, group_id),
            ).fetchall()
            members = []
            if group["role"] == "admin":
                members = c.execute(
                    "SELECT m.user_id, u.username, m.role FROM group_members m JOIN users u USING(user_id) "
                    "WHERE m.group_id = ? ORDER BY u.username",
                    (group_id,),
                ).fetchall()
            return {
                **dict(group),
                "snapshots": [
                    {**dict(n), "owned": n["author_id"] == user_id} for n in notes
                ],
                "materials": [
                    {
                        "source_id": m["source_id"],
                        "file_name": m["file_name"],
                        "version": m["version"],
                        "likes": m["likes"],
                        "liked": bool(m["liked"]),
                        "can_like": bool(m["owner_id"] and m["owner_id"] != user_id),
                    }
                    for m in materials
                ],
                "members": [dict(m) for m in members],
            }

    @router.get("/groups/own/notes")
    def own_notes(request: Request, response: Response):
        response.headers["Cache-Control"] = "private, no-store"
        with access(request) as (c, user_id):
            notes = c.execute(
                "SELECT n.note_id, n.page, n.note_content, f.file_name FROM notes n "
                "JOIN note_owners o USING(note_id) JOIN files f USING(file_id) "
                "WHERE o.user_id = ? ORDER BY n.created_at DESC",
                (user_id,),
            ).fetchall()
            return [dict(n) for n in notes]

    @router.post("/notes/{note_id}/snapshots", status_code=201)
    def publish(note_id: str, data: SnapshotIn, request: Request):
        with access(request, write=True) as (c, user_id):
            group = _membership(c, data.group_id, user_id)
            note = c.execute(
                "SELECT n.*, f.file_name FROM notes n JOIN note_owners o USING(note_id) "
                "JOIN files f USING(file_id) WHERE n.note_id = ? AND o.user_id = ?",
                (note_id, user_id),
            ).fetchone()
            if note is None:
                raise HTTPException(404, "You can only publish your own notes.")
            previous = c.execute(
                "SELECT snapshot_id, version, selected_text, note_content, price, withdrawn "
                "FROM group_snapshots WHERE group_id = ? AND note_id = ? "
                "ORDER BY version DESC LIMIT 1",
                (data.group_id, note_id),
            ).fetchone()
            if (
                previous
                and not previous["withdrawn"]
                and (
                    previous["selected_text"],
                    previous["note_content"],
                    previous["price"],
                )
                == (note["selected_text"], note["note_content"], data.price)
            ):
                return {
                    "snapshot_id": previous["snapshot_id"],
                    "version": previous["version"],
                }
            snapshot_id = str(uuid4())
            version = previous["version"] + 1 if previous else 1
            c.execute(
                "INSERT INTO group_snapshots (snapshot_id, group_id, note_id, author_id, version, course, "
                "file_name, page, selected_text, note_content, price, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                (
                    snapshot_id,
                    data.group_id,
                    note_id,
                    user_id,
                    version,
                    group["course"],
                    note["file_name"],
                    note["page"],
                    note["selected_text"],
                    note["note_content"],
                    data.price,
                    _now(),
                ),
            )
            reward_shared_page(c, user_id, note["file_id"], note["page"])
        return {"snapshot_id": snapshot_id, "version": version}

    @router.get("/snapshots/{snapshot_id}")
    def open_snapshot(snapshot_id: str, request: Request, response: Response):
        response.headers["Cache-Control"] = "private, no-store"
        with access(request) as (c, user_id):
            note = _snapshot(c, snapshot_id, user_id)
            if not _can_open(c, note, user_id):
                raise HTTPException(403, "Use credits to unlock this note first.")
            return {
                key: note[key]
                for key in (
                    "snapshot_id",
                    "author",
                    "version",
                    "course",
                    "file_name",
                    "page",
                    "selected_text",
                    "note_content",
                    "created_at",
                )
            }

    @router.delete("/snapshots/{snapshot_id}")
    def withdraw_snapshot(snapshot_id: str, request: Request):
        with access(request, write=True) as (c, user_id):
            updated = c.execute(
                "UPDATE group_snapshots SET withdrawn=1 WHERE snapshot_id=? AND author_id=?",
                (snapshot_id, user_id),
            )
            if not updated.rowcount:
                raise HTTPException(404, "You can only withdraw notes you published.")
        return {"withdrawn": True}

    @router.post("/snapshots/{snapshot_id}/unlock")
    def unlock(snapshot_id: str, request: Request):
        with access(request, write=True) as (c, user_id):
            snapshot = _snapshot(c, snapshot_id, user_id)
            if not _can_open(c, snapshot, user_id):
                if credit_balance(c, user_id) < snapshot["price"]:
                    raise HTTPException(409, "You do not have enough credits.")
                record_credit(c, user_id, -snapshot["price"], "unlock", snapshot_id)
                c.execute(
                    "INSERT INTO snapshot_unlocks VALUES (?,?)", (snapshot_id, user_id)
                )
            return {"accessible": True, "balance": credit_balance(c, user_id)}

    @router.post("/snapshots/{snapshot_id}/like")
    def like(snapshot_id: str, request: Request):
        with access(request, write=True) as (c, user_id):
            snapshot = _snapshot(c, snapshot_id, user_id)
            if not _can_open(c, snapshot, user_id):
                raise HTTPException(403, "Use credits to unlock this note first.")
            if snapshot["author_id"] == user_id:
                raise HTTPException(400, "You cannot like your own shared notes.")
            inserted = c.execute(
                "INSERT OR IGNORE INTO snapshot_likes VALUES (?,?)",
                (snapshot_id, user_id),
            )
            if inserted.rowcount:
                reward_like(
                    c, snapshot["author_id"], "note", snapshot["note_id"], user_id
                )
        return {"liked": True}

    def permitted_hits(group_id, request, hits):
        with access(request) as (c, user_id):
            group = _membership(c, group_id, user_id)
            allowed = {
                row["chunk_id"]
                for row in _eligible_chunks(c, group_id, user_id, group["course"])
            }
        return [hit for hit in hits if hit.chunk_id in allowed]

    def search_group(group_id, question, request, *, answer=False):
        with access(request) as (c, user_id):
            group = _membership(c, group_id, user_id)
            rows = _eligible_chunks(c, group_id, user_id, group["course"])
        if answer:
            hits, mode = retrieve_for_chat(retriever, question, rows, rewrite_query)
        else:
            hits, mode = retriever.retrieve(
                question, rows, candidate_k=20, evidence_k=5
            )
        permitted = permitted_hits(group_id, request, hits)
        response = None
        if answer and permitted:
            response = generate_answer(question, permitted)
            current = permitted_hits(group_id, request, permitted)
            if len(current) != len(permitted):
                response = "Access to the group sources changed. Please ask again."
            elif not response:
                response = "The model did not produce an answer. You can still review the sources below."
            permitted = current

        evidence = {}
        for hit in permitted:
            evidence.setdefault(
                (hit.file_id, hit.page),
                {
                    "source_id": hit.file_id,
                    "page": hit.page,
                    "snippet": hit.content[:240],
                    "kind": "snapshot" if hit.chunk_id == hit.file_id else "material",
                },
            )
        return {
            "answer": response,
            "retrieval_mode": mode,
            "evidence": list(evidence.values()),
        }

    @router.post("/groups/{group_id}/search")
    def search(group_id: str, data: GroupSearchIn, request: Request):
        return search_group(group_id, data.question, request)

    @router.post("/groups/{group_id}/ask")
    def ask(group_id: str, data: GroupSearchIn, request: Request):
        return search_group(group_id, data.question, request, answer=True)

    @router.post("/groups/{group_id}/materials", status_code=201)
    def upload_material(
        group_id: str,
        request: Request,
        file: Annotated[UploadFile, File(...)],
        replaces: str | None = None,
    ):
        with access(request) as (c, user_id):
            group = _membership(c, group_id, user_id, admin=True)
        filename = Path(file.filename or "").name
        if not filename.lower().endswith(".pdf"):
            raise HTTPException(400, "Upload a PDF for group materials.")
        source_id = str(uuid4())
        storage.mkdir(parents=True, exist_ok=True)
        path = storage / f"{source_id}.pdf"
        saved = False
        try:
            remaining = MAX_PDF_BYTES
            with path.open("xb") as out:
                while block := file.file.read(1024 * 1024):
                    remaining -= len(block)
                    if remaining < 0:
                        raise HTTPException(413, "Group PDFs must be 50 MB or smaller.")
                    out.write(block)
            try:
                chunks, _, pages = extract_pdf(path, source_id, group["course"])
            except Exception as exc:
                raise HTTPException(422, "This PDF could not be read.") from exc
            if not pages:
                raise HTTPException(422, "This PDF has no readable pages.")
            with path.open("rb") as pdf_file:
                fingerprint = hashlib.file_digest(pdf_file, "sha256").hexdigest()
            with access(request, write=True) as (c, user_id):
                _membership(c, group_id, user_id, admin=True)
                family_id, version = source_id, 1
                if replaces:
                    old = c.execute(
                        "SELECT family_id, version FROM group_materials "
                        "WHERE source_id=? AND group_id=? AND active=1",
                        (replaces, group_id),
                    ).fetchone()
                    if old is None:
                        raise HTTPException(
                            404, "The material you are replacing is no longer active."
                        )
                    family_id, version = old["family_id"], old["version"] + 1
                    c.execute(
                        "UPDATE group_materials SET active=0 WHERE source_id=?",
                        (replaces,),
                    )
                c.execute(
                    "INSERT INTO group_materials VALUES (?,?,?,?,?,1)",
                    (source_id, group_id, family_id, version, filename),
                )
                c.execute(
                    "INSERT INTO group_material_owners VALUES (?,?)",
                    (source_id, user_id),
                )
                reward_upload(c, user_id, fingerprint, len(pages))
                c.executemany(
                    "INSERT INTO group_material_chunks VALUES (?,?,?,?)",
                    (chunk[:4] for chunk in chunks),
                )
            saved = True
            return {"source_id": source_id, "version": version}
        finally:
            if not saved:
                path.unlink(missing_ok=True)

    @router.post("/groups/{group_id}/materials/{source_id}/like")
    def like_material(group_id: str, source_id: str, request: Request):
        with access(request, write=True) as (c, user_id):
            _membership(c, group_id, user_id)
            row = c.execute(
                "SELECT family_id, user_id FROM group_materials "
                "JOIN group_material_owners USING(source_id) "
                "WHERE group_id=? AND source_id=? AND active=1",
                (group_id, source_id),
            ).fetchone()
            if row is None:
                raise HTTPException(404, "This PDF is unavailable for likes.")
            if row["user_id"] == user_id:
                raise HTTPException(400, "You cannot like your own PDF.")
            reward_like(c, row["user_id"], "pdf", row["family_id"], user_id)
        return {"liked": True}

    @router.delete("/groups/{group_id}/materials/{source_id}")
    def withdraw_material(group_id: str, source_id: str, request: Request):
        with access(request, write=True) as (c, user_id):
            _membership(c, group_id, user_id, admin=True)
            updated = c.execute(
                "UPDATE group_materials SET active=0 WHERE group_id=? AND source_id=?",
                (group_id, source_id),
            )
            if not updated.rowcount:
                raise HTTPException(404, "This group material does not exist.")
        return {"withdrawn": True}

    @router.get("/groups/{group_id}/materials/{source_id}")
    def open_material(group_id: str, source_id: str, request: Request):
        with access(request) as (c, user_id):
            _membership(c, group_id, user_id)
            row = c.execute(
                "SELECT source_id FROM group_materials WHERE group_id=? AND source_id=? AND active=1",
                (group_id, source_id),
            ).fetchone()
        if row is None:
            raise HTTPException(
                404, "This group material was withdrawn or does not exist."
            )
        path = storage / f"{row['source_id']}.pdf"
        if not path.is_file():
            raise HTTPException(404, "The group PDF file could not be found.")
        return FileResponse(
            path,
            media_type="application/pdf",
            headers={"Cache-Control": "private, no-store"},
        )

    return router
