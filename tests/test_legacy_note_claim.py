"""A first account can keep notes from the pre-account local prototype."""

import gc
import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path

from fastapi.testclient import TestClient

import main


class LegacyNoteClaimTests(unittest.TestCase):
    def test_first_registered_user_receives_unowned_legacy_notes(self):
        with tempfile.TemporaryDirectory() as folder:
            previous = main.DB_PATH
            main.DB_PATH = Path(folder) / "course_kb.db"
            try:
                main.init_db()
                with closing(sqlite3.connect(main.DB_PATH)) as connection, connection:
                    connection.execute(
                        "INSERT INTO files (file_id, file_name) VALUES ('old-pdf','Lecture.pdf')"
                    )
                    connection.execute(
                        "INSERT INTO notes (note_id, file_id, page, selected_text, note_content) "
                        "VALUES ('old-note','old-pdf',1,'source','legacy insight')"
                    )
                with TestClient(main.app) as client:
                    response = client.post(
                        "/api/auth/register",
                        json={"username": "first-student", "password": "password123"},
                    )
                self.assertEqual(response.status_code, 200, response.text)
                with closing(sqlite3.connect(main.DB_PATH)) as connection:
                    owner = connection.execute(
                        "SELECT user_id FROM note_owners WHERE note_id='old-note'"
                    ).fetchone()
                    self.assertIsNotNone(owner)
            finally:
                main.DB_PATH = previous
                gc.collect()


if __name__ == "__main__":
    unittest.main()
