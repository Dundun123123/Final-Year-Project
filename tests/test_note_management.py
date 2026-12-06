"""A learner can manage only their own notes without altering published copies."""

import hashlib
import sqlite3
import tempfile
import time
import unittest
from contextlib import closing
from pathlib import Path

from fastapi import FastAPI
from fastapi.testclient import TestClient

from services.group_access import COOKIE, SCHEMA
from services.markdown_pipeline import update_second_markdown
from services.note_management import create_note_management_router


class RetrieverStub:
    def __init__(self):
        self.invalidations = 0

    def invalidate(self):
        self.invalidations += 1


class NoteManagementTests(unittest.TestCase):
    def test_edit_delete_owner_and_preserve_published_snapshot(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            database = root / "notes.db"

            def db():
                connection = sqlite3.connect(database)
                connection.row_factory = sqlite3.Row
                return connection

            with closing(db()) as connection, connection:
                connection.executescript(
                    "CREATE TABLE users (user_id TEXT PRIMARY KEY);"
                    "CREATE TABLE files (file_id TEXT PRIMARY KEY, file_name TEXT, subject TEXT);"
                    "CREATE TABLE notes (note_id TEXT PRIMARY KEY, file_id TEXT, page INTEGER, "
                    "selected_text TEXT, note_content TEXT, x0 REAL, y0 REAL, x1 REAL, y1 REAL, created_at TEXT);"
                    "CREATE TABLE chunks (chunk_id TEXT PRIMARY KEY, content TEXT);"
                    + SCHEMA
                )
                connection.execute(
                    "INSERT INTO files VALUES ('f1','Lecture.pdf','Cloud')"
                )
                connection.execute(
                    "INSERT INTO notes VALUES ('n1','f1',4,'Grid','old',1,2,3,4,'2026-01-01')"
                )
                connection.execute("INSERT INTO chunks VALUES ('note_n1','old')")
                connection.execute("INSERT INTO note_owners VALUES ('n1','author')")
                connection.execute(
                    "INSERT INTO group_snapshots (snapshot_id,group_id,note_id,author_id,version,course,"
                    "file_name,page,selected_text,note_content,price,created_at) "
                    "VALUES ('s1','g1','n1','author',1,'Cloud','Lecture.pdf',4,'Grid','old',5,'2026-01-01')"
                )
                for user in ("author", "other"):
                    connection.execute("INSERT INTO users VALUES (?)", (user,))
                    connection.execute(
                        "INSERT INTO learning_sessions VALUES (?,?,?)",
                        (
                            hashlib.sha256(user.encode()).hexdigest(),
                            user,
                            int(time.time()) + 3600,
                        ),
                    )

            retriever = RetrieverStub()
            app = FastAPI()
            app.include_router(
                create_note_management_router(
                    db,
                    root / "second_markdown",
                    update_second_markdown,
                    lambda *args, **kwargs: None,
                    retriever,
                )
            )
            with TestClient(app) as author, TestClient(app) as other:
                author.cookies.set(COOKIE, "author")
                other.cookies.set(COOKIE, "other")
                self.assertEqual(len(author.get("/api/notes?file_id=f1").json()), 1)
                self.assertEqual(other.get("/api/notes?file_id=f1").json(), [])
                self.assertEqual(
                    other.put("/api/notes/n1", json={"note_content": "x"}).status_code,
                    404,
                )
                self.assertEqual(
                    author.put(
                        "/api/notes/n1", json={"note_content": "new"}
                    ).status_code,
                    200,
                )
                with closing(db()) as connection:
                    self.assertIn(
                        "笔记：new",
                        connection.execute("SELECT content FROM chunks").fetchone()[0],
                    )
                self.assertIn(
                    "new",
                    (root / "second_markdown/author/f1.md").read_text(encoding="utf-8"),
                )
                self.assertEqual(author.delete("/api/notes/n1").status_code, 200)
                self.assertEqual(author.get("/api/notes?file_id=f1").json(), [])
                with closing(db()) as connection:
                    self.assertIsNone(
                        connection.execute(
                            "SELECT 1 FROM chunks WHERE chunk_id='note_n1'"
                        ).fetchone()
                    )
                    self.assertEqual(
                        connection.execute(
                            "SELECT note_content FROM group_snapshots WHERE snapshot_id='s1'"
                        ).fetchone()[0],
                        "old",
                    )
                self.assertNotIn(
                    "new",
                    (root / "second_markdown/author/f1.md").read_text(encoding="utf-8"),
                )
                self.assertEqual(retriever.invalidations, 2)
