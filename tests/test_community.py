import hashlib
import sqlite3
import tempfile
import time
import unittest
from contextlib import closing
from pathlib import Path

from fastapi import FastAPI
from fastapi.testclient import TestClient

from services.community import SCHEMA, create_community_router
from services.credits import record_credit
from services.group_access import COOKIE
from services.group_access import SCHEMA as GROUP_SCHEMA


class CommunityTests(unittest.TestCase):
    def test_preview_group_access_and_single_debit(self):
        with tempfile.TemporaryDirectory() as folder:

            def db():
                c = sqlite3.connect(Path(folder) / "data.db")
                c.row_factory = sqlite3.Row
                return c

            with closing(db()) as c, c:
                c.executescript(
                    "CREATE TABLE users(user_id TEXT, username TEXT); CREATE TABLE files(file_id TEXT,subject TEXT,file_name TEXT); CREATE TABLE notes(note_id TEXT,file_id TEXT,page INTEGER,note_content TEXT,created_at TEXT);"
                    + GROUP_SCHEMA
                    + SCHEMA
                )
                for user in ("author", "member", "visitor"):
                    c.execute("INSERT INTO users VALUES (?,?)", (user, user))
                    c.execute(
                        "INSERT INTO learning_sessions VALUES (?,?,?)",
                        (
                            hashlib.sha256(user.encode()).hexdigest(),
                            user,
                            int(time.time()) + 3600,
                        ),
                    )
                c.execute(
                    "INSERT INTO course_groups VALUES ('g','Group','Cloud','University','CS')"
                )
                for user in ("author", "member"):
                    c.execute(
                        "INSERT INTO group_members VALUES ('g',?,'member')", (user,)
                    )
                c.execute("INSERT INTO files VALUES ('f','Cloud','Lecture.pdf')")
                for n in range(1, 7):
                    c.execute(
                        "INSERT INTO notes VALUES (?,?,?,?,?)",
                        (str(n), "f", n, f"Note {n}", "2026"),
                    )
                    c.execute(
                        "INSERT INTO note_owners VALUES (?,?)", (str(n), "author")
                    )
                record_credit(c, "visitor", 20, "test", "one")
            app = FastAPI()
            app.include_router(create_community_router(db))
            with TestClient(app) as client:
                client.cookies.set(COOKIE, "author")
                r = client.post(
                    "/api/community/books",
                    json={
                        "title": "Cloud",
                        "group_id": "g",
                        "note_ids": [str(n) for n in range(1, 7)],
                        "price": 10,
                    },
                )
                self.assertEqual(r.status_code, 201, r.text)
                url = "/api/community/books/" + r.json()["book_id"]
                client.cookies.set(COOKIE, "member")
                self.assertEqual(len(client.get(url).json()["pages"]), 6)
                client.cookies.set(COOKIE, "visitor")
                preview = client.get(url).json()
                self.assertEqual(len(preview["pages"]), 5)
                self.assertFalse(preview["full_access"])
                self.assertEqual(client.post(url + "/unlock").json()["balance"], 10)
                self.assertEqual(client.post(url + "/unlock").json()["balance"], 10)
                self.assertEqual(len(client.get(url).json()["pages"]), 6)
