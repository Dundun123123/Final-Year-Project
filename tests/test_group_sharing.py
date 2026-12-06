"""End-to-end access and credit checks for the local collaboration pilot."""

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

from services.group_access import COOKIE, SCHEMA
from services.group_sharing import _eligible_chunks, create_group_router


class GroupSharingTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.db_path = Path(self.temp.name) / "groups.db"

        def db():
            connection = sqlite3.connect(self.db_path)
            connection.row_factory = sqlite3.Row
            return connection

        self.db = db
        with closing(db()) as connection, connection:
            connection.executescript(
                "CREATE TABLE users (user_id TEXT PRIMARY KEY, username TEXT, created_at TEXT);"
                "CREATE TABLE files (file_id TEXT PRIMARY KEY, file_name TEXT);"
                "CREATE TABLE notes (note_id TEXT PRIMARY KEY, file_id TEXT, page INTEGER,"
                "selected_text TEXT, note_content TEXT, created_at TEXT);" + SCHEMA
            )
            for user_id in ("teacher", "student", "stranger"):
                connection.execute(
                    "INSERT INTO users VALUES (?,?,?)", (user_id, user_id, "2026-01-01")
                )
                token = f"session-{user_id}"
                connection.execute(
                    "INSERT INTO learning_sessions VALUES (?,?,?)",
                    (
                        hashlib.sha256(token.encode()).hexdigest(),
                        user_id,
                        int(time.time()) + 3600,
                    ),
                )
            connection.execute("INSERT INTO files VALUES ('file-1','Lecture.pdf')")
            for page in range(1, 6):
                note_id = f"note-{page}"
                connection.execute(
                    "INSERT INTO notes VALUES (?,?,?,?,?,?)",
                    (
                        note_id,
                        "file-1",
                        page,
                        f"Excerpt {page}",
                        f"Explanation {page}",
                        "2026-01-01",
                    ),
                )
                connection.execute(
                    "INSERT INTO note_owners VALUES (?,?)", (note_id, "teacher")
                )

        app = FastAPI()
        app.include_router(
            create_group_router(
                db, Path(self.temp.name) / "materials", None, None, None
            )
        )
        self.clients = {}
        for user_id in ("teacher", "student", "stranger"):
            client = TestClient(app)
            client.cookies.set(COOKIE, f"session-{user_id}")
            self.clients[user_id] = client

    def tearDown(self):
        for client in self.clients.values():
            client.close()
        self.temp.cleanup()

    def create_group(self):
        response = self.clients["teacher"].post(
            "/api/groups",
            json={
                "name": "Cloud Study",
                "university": "Example University",
                "major": "Computer Science",
                "course": "CST435W",
            },
        )
        self.assertEqual(response.status_code, 201, response.text)
        return response.json()["group_id"]

    def join(self, group_id):
        token = (
            self.clients["teacher"]
            .post(f"/api/groups/{group_id}/invite")
            .json()["token"]
        )
        response = self.clients["student"].post(
            "/api/groups/join", json={"token": token}
        )
        self.assertEqual(response.status_code, 200, response.text)
        return token

    def test_invitation_rotation_and_membership(self):
        group_id = self.create_group()
        teacher = self.clients["teacher"]
        student = self.clients["student"]
        stranger = self.clients["stranger"]
        self.assertEqual(stranger.get(f"/api/groups/{group_id}").status_code, 403)
        old_token = self.join(group_id)
        details = student.get(f"/api/groups/{group_id}").json()
        self.assertEqual(details["university"], "Example University")
        self.assertEqual(details["major"], "Computer Science")
        teacher.post(f"/api/groups/{group_id}/invite")
        self.assertEqual(
            stranger.post("/api/groups/join", json={"token": old_token}).status_code,
            404,
        )
        teacher.delete(f"/api/groups/{group_id}/members/student")
        self.assertEqual(student.get(f"/api/groups/{group_id}").status_code, 403)

    def test_unlock_is_charged_once_and_revocation_blocks_access(self):
        group_id = self.create_group()
        self.join(group_id)
        teacher = self.clients["teacher"]
        student = self.clients["student"]
        snapshot = teacher.post(
            "/api/notes/note-1/snapshots",
            json={"group_id": group_id, "price": 7},
        )
        self.assertEqual(snapshot.status_code, 201, snapshot.text)
        snapshot_id = snapshot.json()["snapshot_id"]
        self.assertEqual(student.get(f"/api/snapshots/{snapshot_id}").status_code, 403)
        with closing(self.db()) as connection:
            self.assertNotIn(
                snapshot_id,
                [
                    row["chunk_id"]
                    for row in _eligible_chunks(
                        connection, group_id, "student", "CST435W"
                    )
                ],
            )

        first = student.post(
            "/api/credits/demo-orders", json={"order_id": str(uuid4())}
        ).json()
        second = student.post(
            "/api/credits/demo-orders", json={"order_id": str(uuid4())}
        ).json()
        self.assertTrue(first["granted"])
        self.assertFalse(second["granted"])
        self.assertEqual(second["balance"], 10)

        unlocked = student.post(f"/api/snapshots/{snapshot_id}/unlock")
        self.assertEqual(unlocked.status_code, 200, unlocked.text)
        self.assertEqual(unlocked.json()["balance"], 3)
        self.assertEqual(
            student.post(f"/api/snapshots/{snapshot_id}/unlock").json()["balance"], 3
        )
        with closing(self.db()) as connection:
            self.assertIn(
                snapshot_id,
                [
                    row["chunk_id"]
                    for row in _eligible_chunks(
                        connection, group_id, "student", "CST435W"
                    )
                ],
            )
        with closing(self.db()) as connection, connection:
            connection.execute(
                "UPDATE notes SET note_content='Edited private note' WHERE note_id='note-1'"
            )
        self.assertEqual(
            student.get(f"/api/snapshots/{snapshot_id}").json()["note_content"],
            "Explanation 1",
        )
        teacher.delete(f"/api/groups/{group_id}/members/student")
        self.assertEqual(student.get(f"/api/snapshots/{snapshot_id}").status_code, 403)

    def test_shared_page_reward_counts_distinct_pages_once(self):
        group_id = self.create_group()
        teacher = self.clients["teacher"]
        for page in range(1, 6):
            response = teacher.post(
                f"/api/notes/note-{page}/snapshots",
                json={"group_id": group_id, "price": 0},
            )
            self.assertEqual(response.status_code, 201, response.text)
        credits = teacher.get("/api/credits").json()
        self.assertEqual(credits["shared_pages"], 5)
        self.assertEqual(credits["balance"], 10)
        teacher.post(
            "/api/notes/note-5/snapshots",
            json={"group_id": group_id, "price": 0},
        )
        self.assertEqual(teacher.get("/api/credits").json()["balance"], 10)


if __name__ == "__main__":
    unittest.main()
