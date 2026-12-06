import hashlib
import sqlite3
import tempfile
import time
import unittest
from contextlib import closing
from pathlib import Path
from uuid import uuid4

from fastapi import FastAPI
from fastapi.testclient import TestClient

from services.classroom_notes import create_classroom_router
from services.group_access import COOKIE, SCHEMA


class ClassroomNoteTests(unittest.TestCase):
    def test_page_notes_save_once_and_refresh_index(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)

            def db():
                c = sqlite3.connect(root / "notes.db")
                c.row_factory = sqlite3.Row
                return c

            with closing(db()) as c, c:
                c.executescript(
                    "CREATE TABLE users(user_id TEXT PRIMARY KEY); CREATE TABLE files(file_id TEXT, file_name TEXT, subject TEXT); CREATE TABLE pages(file_id TEXT,page INTEGER); CREATE TABLE notes(note_id TEXT PRIMARY KEY,file_id TEXT,page INTEGER,selected_text TEXT,note_content TEXT,x0 REAL,y0 REAL,x1 REAL,y1 REAL,created_at TEXT); CREATE TABLE chunks(chunk_id TEXT,file_id TEXT,page INTEGER,content TEXT,bbox_json TEXT,subject TEXT);"
                    + SCHEMA
                )
                c.execute("INSERT INTO users VALUES ('owner')")
                c.execute(
                    "INSERT INTO learning_sessions VALUES (?,?,?)",
                    (
                        hashlib.sha256(b"owner").hexdigest(),
                        "owner",
                        int(time.time()) + 3600,
                    ),
                )
                c.execute("INSERT INTO files VALUES ('f','Lecture.pdf','Cloud')")
                c.executemany("INSERT INTO pages VALUES ('f',?)", [(4,), (5,)])

            refreshed = []

            class Retriever:
                def invalidate(self):
                    refreshed.append("index")

            app = FastAPI()
            app.include_router(
                create_classroom_router(
                    db,
                    root / "markdown",
                    lambda *args, **kw: refreshed.append(args[0]),
                    None,
                    Retriever(),
                )
            )
            data = {
                "session_id": str(uuid4()),
                "pages": [
                    {
                        "file_id": "f",
                        "page": 4,
                        "content": "[00:00–02:30] first\n[08:20–10:00] return",
                    },
                    {"file_id": "f", "page": 5, "content": "[02:30–05:10] second"},
                ],
            }
            with TestClient(app) as client:
                self.assertEqual(
                    client.post("/api/classroom/save", json=data).status_code, 401
                )
                client.cookies.set(COOKIE, "owner")
                self.assertEqual(
                    client.post("/api/classroom/save", json=data).status_code, 200
                )
                self.assertEqual(
                    client.post("/api/classroom/save", json=data).status_code, 200
                )
            with closing(db()) as c:
                notes = c.execute("SELECT * FROM notes ORDER BY page").fetchall()
                self.assertEqual(len(notes), 2)
                self.assertIn("return", notes[0]["note_content"])
                self.assertIsNone(notes[0]["x0"])
                self.assertEqual(
                    c.execute("SELECT COUNT(*) FROM chunks").fetchone()[0], 2
                )
            self.assertEqual(refreshed, ["index", "f", "index", "f"])
