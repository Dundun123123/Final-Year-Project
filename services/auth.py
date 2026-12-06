"""Local sign-in, registration and migration of pre-account personal notes."""

import hashlib
import sqlite3
from contextlib import closing
from datetime import datetime
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel

from services.group_access import start_session


class AuthIn(BaseModel):
    username: str
    password: str


def password_digest(password: str) -> str:
    return hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), b"course-kb-local-v1", 120000
    ).hex()


def create_auth_router(db):
    router = APIRouter(prefix="/api/auth")

    @router.post("/register")
    def register(data: AuthIn, request: Request, response: Response):
        username = data.username.strip()
        if len(username) < 2 or len(data.password) < 6:
            raise HTTPException(400, "用户名至少 2 个字符，密码至少 6 个字符")
        user_id = str(uuid4())
        try:
            with closing(db()) as c, c:
                c.execute("BEGIN IMMEDIATE")
                first_account = c.execute(
                    "SELECT NOT EXISTS (SELECT 1 FROM users)"
                ).fetchone()[0]
                c.execute(
                    "INSERT INTO users VALUES (?,?,?,?)",
                    (
                        user_id,
                        username,
                        password_digest(data.password),
                        datetime.now().isoformat(),
                    ),
                )
                if first_account:
                    c.execute(
                        "INSERT OR IGNORE INTO note_owners (note_id,user_id) SELECT n.note_id,? FROM notes n LEFT JOIN note_owners o USING(note_id) WHERE o.note_id IS NULL",
                        (user_id,),
                    )
                start_session(c, request, response, user_id)
        except sqlite3.IntegrityError as exc:
            raise HTTPException(409, "该用户名已存在，请直接登录") from exc
        return {"username": username, "message": "本地账号已创建"}

    @router.post("/login")
    def login(data: AuthIn, request: Request, response: Response):
        with closing(db()) as c, c:
            user = c.execute(
                "SELECT user_id,username,password_hash FROM users WHERE username=?",
                (data.username.strip(),),
            ).fetchone()
            if not user or user["password_hash"] != password_digest(data.password):
                raise HTTPException(401, "用户名或密码不正确")
            start_session(c, request, response, user["user_id"])
        return {"username": user["username"], "message": "登录成功"}

    return router
