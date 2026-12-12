"""Server-side identity and storage for course sharing and credits."""

import hashlib
import secrets
import time

from fastapi import HTTPException, Request, Response

COOKIE = "course_kb_session"
SESSION_SECONDS = 7 * 24 * 60 * 60

SCHEMA = """
CREATE TABLE IF NOT EXISTS learning_sessions (
    token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS note_owners (
    note_id TEXT PRIMARY KEY, user_id TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS course_groups (
    group_id TEXT PRIMARY KEY, name TEXT NOT NULL, course TEXT NOT NULL,
    university TEXT NOT NULL DEFAULT '', major TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS group_invites (
    group_id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS group_members (
    group_id TEXT NOT NULL, user_id TEXT NOT NULL, role TEXT NOT NULL,
    PRIMARY KEY (group_id, user_id)
);
CREATE TABLE IF NOT EXISTS group_snapshots (
    snapshot_id TEXT PRIMARY KEY, group_id TEXT NOT NULL, note_id TEXT NOT NULL,
    author_id TEXT NOT NULL, version INTEGER NOT NULL, course TEXT NOT NULL,
    file_name TEXT NOT NULL, page INTEGER NOT NULL, selected_text TEXT NOT NULL,
    note_content TEXT NOT NULL, price INTEGER NOT NULL,
    withdrawn INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL,
    UNIQUE (group_id, note_id, version)
);
CREATE INDEX IF NOT EXISTS group_snapshots_group ON group_snapshots(group_id, withdrawn);
CREATE TABLE IF NOT EXISTS group_materials (
    source_id TEXT PRIMARY KEY, group_id TEXT NOT NULL, family_id TEXT NOT NULL,
    version INTEGER NOT NULL, file_name TEXT NOT NULL, active INTEGER NOT NULL,
    UNIQUE (group_id, family_id, version)
);
CREATE INDEX IF NOT EXISTS group_materials_group ON group_materials(group_id, active);
CREATE TABLE IF NOT EXISTS group_material_chunks (
    chunk_id TEXT PRIMARY KEY, file_id TEXT NOT NULL, page INTEGER NOT NULL,
    content TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS group_material_chunks_file ON group_material_chunks(file_id);
CREATE TABLE IF NOT EXISTS credit_ledger (
    entry_id INTEGER PRIMARY KEY, user_id TEXT NOT NULL, amount INTEGER NOT NULL,
    activity TEXT NOT NULL, reference TEXT NOT NULL, created_at TEXT NOT NULL,
    UNIQUE (user_id, activity, reference)
);
CREATE TABLE IF NOT EXISTS snapshot_unlocks (
    snapshot_id TEXT NOT NULL, user_id TEXT NOT NULL,
    PRIMARY KEY (snapshot_id, user_id)
);
CREATE TABLE IF NOT EXISTS user_profiles (
    user_id TEXT PRIMARY KEY, display_name TEXT NOT NULL,
    bio TEXT NOT NULL DEFAULT '', avatar TEXT
);
CREATE TABLE IF NOT EXISTS credit_uploads (
    user_id TEXT NOT NULL, fingerprint TEXT NOT NULL, page_count INTEGER NOT NULL,
    PRIMARY KEY (user_id, fingerprint)
);
CREATE TABLE IF NOT EXISTS credit_shared_pages (
    user_id TEXT NOT NULL, file_id TEXT NOT NULL, page INTEGER NOT NULL,
    PRIMARY KEY (user_id, file_id, page)
);
CREATE TABLE IF NOT EXISTS credit_downloads (
    user_id TEXT NOT NULL, book_id TEXT NOT NULL, page_count INTEGER NOT NULL,
    PRIMARY KEY (user_id, book_id)
);
CREATE TABLE IF NOT EXISTS admin_membership_actions (
    action_id INTEGER PRIMARY KEY, admin_id TEXT NOT NULL, user_id TEXT NOT NULL,
    group_id TEXT NOT NULL, action TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS admin_actions (
    action_id INTEGER PRIMARY KEY, admin_id TEXT NOT NULL, book_id TEXT NOT NULL,
    action TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS credit_likes (
    owner_id TEXT NOT NULL, item_type TEXT NOT NULL, item_id TEXT NOT NULL, liker_id TEXT NOT NULL,
    PRIMARY KEY (owner_id, item_type, item_id, liker_id)
);
CREATE TABLE IF NOT EXISTS group_material_owners (
    source_id TEXT PRIMARY KEY, user_id TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS snapshot_likes (
    snapshot_id TEXT NOT NULL, user_id TEXT NOT NULL,
    PRIMARY KEY (snapshot_id, user_id)
);
"""


def _digest(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def start_session(connection, request: Request, response: Response, user_id: str):
    now = int(time.time())
    token = secrets.token_urlsafe(32)
    connection.execute("DELETE FROM learning_sessions WHERE expires <= ?", (now,))
    previous = request.cookies.get(COOKIE)
    if previous:
        connection.execute(
            "DELETE FROM learning_sessions WHERE token_hash = ?", (_digest(previous),)
        )
    connection.execute(
        "INSERT INTO learning_sessions VALUES (?,?,?)",
        (_digest(token), user_id, now + SESSION_SECONDS),
    )
    response.set_cookie(
        COOKIE,
        token,
        max_age=SESSION_SECONDS,
        httponly=True,
        samesite="strict",
        secure=request.url.scheme == "https",
    )


def session_user(connection, request: Request) -> str | None:
    token = request.cookies.get(COOKIE)
    if not token:
        return None
    row = connection.execute(
        "SELECT user_id FROM learning_sessions JOIN users USING(user_id) "
        "WHERE token_hash = ? AND expires > ?",
        (_digest(token), int(time.time())),
    ).fetchone()
    return row["user_id"] if row else None


def require_user(connection, request: Request) -> str:
    user_id = session_user(connection, request)
    if user_id is None:
        raise HTTPException(401, "Sign in with your local account.")
    return user_id


def end_session(connection, request: Request, response: Response):
    token = request.cookies.get(COOKIE)
    if token:
        connection.execute(
            "DELETE FROM learning_sessions WHERE token_hash = ?", (_digest(token),)
        )
    response.delete_cookie(
        COOKIE, httponly=True, samesite="strict", secure=request.url.scheme == "https"
    )
