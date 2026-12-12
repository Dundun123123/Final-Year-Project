"""Site administration for explicitly configured, authenticated local accounts."""

import os
from contextlib import closing
from datetime import UTC, datetime

from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel

from services.group_access import require_user


def is_site_admin(connection, user_id):
    usernames = {value.strip() for value in os.getenv("ADMIN_USERNAMES", "").split(",")}
    row = connection.execute(
        "SELECT username FROM users WHERE user_id=?", (user_id,)
    ).fetchone()
    return bool(row and row["username"] in usernames)


class MembershipUpdate(BaseModel):
    joined: bool


class BookModeration(BaseModel):
    hidden: bool


def create_admin_router(db):
    router = APIRouter(prefix="/api/admin")

    def authorize(c, request):
        user = require_user(c, request)
        if not is_site_admin(c, user):
            raise HTTPException(403, "Administrator access required.")
        return user

    @router.get("/dashboard")
    def dashboard(request: Request, response: Response):
        response.headers["Cache-Control"] = "private, no-store"
        with closing(db()) as c, c:
            c.execute("BEGIN")
            authorize(c, request)
            counts = c.execute(
                "SELECT (SELECT COUNT(*) FROM users) AS users, "
                "(SELECT COUNT(*) FROM course_groups) AS groups, "
                "(SELECT COUNT(*) FROM community_books WHERE withdrawn=0) AS publications, "
                "(SELECT COALESCE(SUM(amount),0) FROM credit_ledger) AS credits"
            ).fetchone()
            books = c.execute(
                "SELECT b.book_id,b.title,b.subject,u.username,b.created_at,b.withdrawn, "
                "EXISTS(SELECT 1 FROM community_moderation m WHERE m.book_id=b.book_id) AS hidden, "
                "(SELECT COUNT(*) FROM community_pages p WHERE p.book_id=b.book_id) AS pages "
                "FROM community_books b JOIN users u ON b.author_id=u.user_id "
                "ORDER BY b.created_at DESC"
            ).fetchall()
            actions = c.execute(
                "SELECT a.action,a.created_at,b.title,u.username FROM admin_actions a "
                "JOIN community_books b USING(book_id) JOIN users u ON u.user_id=a.admin_id "
                "ORDER BY a.action_id DESC LIMIT 20"
            ).fetchall()
            accounts = c.execute(
                "SELECT u.user_id, u.username, COALESCE(p.display_name,u.username) AS display_name, "
                "u.created_at, COALESCE(l.balance,0) AS balance, COALESCE(g.groups,0) AS groups "
                "FROM users u LEFT JOIN user_profiles p USING(user_id) "
                "LEFT JOIN (SELECT user_id,SUM(amount) balance FROM credit_ledger GROUP BY user_id) l USING(user_id) "
                "LEFT JOIN (SELECT user_id,COUNT(*) groups FROM group_members GROUP BY user_id) g USING(user_id) "
                "ORDER BY u.username"
            ).fetchall()
            membership_actions = c.execute(
                "SELECT a.action,a.created_at,g.name AS title,u.username,t.username AS member "
                "FROM admin_membership_actions a JOIN course_groups g USING(group_id) "
                "JOIN users u ON u.user_id=a.admin_id JOIN users t ON t.user_id=a.user_id "
                "ORDER BY a.action_id DESC LIMIT 20"
            ).fetchall()
            history = sorted(
                [dict(row) for row in [*actions, *membership_actions]],
                key=lambda row: row["created_at"],
                reverse=True,
            )[:20]
            return {
                "counts": dict(counts),
                "accounts": [dict(row) for row in accounts],
                "books": [dict(row) for row in books],
                "actions": history,
            }

    def target_account(c, user_id):
        account = c.execute(
            "SELECT user_id,username FROM users WHERE user_id=?", (user_id,)
        ).fetchone()
        if account is None:
            raise HTTPException(404, "Account not found.")
        return account

    @router.get("/accounts/{user_id}/groups")
    def account_groups(user_id: str, request: Request, response: Response):
        response.headers["Cache-Control"] = "private, no-store"
        with closing(db()) as c, c:
            c.execute("BEGIN")
            authorize(c, request)
            account = target_account(c, user_id)
            groups = c.execute(
                "SELECT g.group_id,g.name,g.course,m.role FROM course_groups g "
                "LEFT JOIN group_members m ON m.group_id=g.group_id AND m.user_id=? "
                "ORDER BY g.name,g.course,g.group_id",
                (user_id,),
            ).fetchall()
            return {
                "username": account["username"],
                "groups": [dict(row) for row in groups],
            }

    @router.put("/accounts/{user_id}/groups/{group_id}")
    def update_membership(
        user_id: str, group_id: str, data: MembershipUpdate, request: Request
    ):
        with closing(db()) as c, c:
            c.execute("BEGIN IMMEDIATE")
            admin_id = authorize(c, request)
            target_account(c, user_id)
            if not c.execute(
                "SELECT 1 FROM course_groups WHERE group_id=?", (group_id,)
            ).fetchone():
                raise HTTPException(404, "Course group not found.")
            member = c.execute(
                "SELECT role FROM group_members WHERE group_id=? AND user_id=?",
                (group_id, user_id),
            ).fetchone()
            if data.joined:
                changed = c.execute(
                    "INSERT OR IGNORE INTO group_members VALUES (?,?,'member')",
                    (group_id, user_id),
                ).rowcount
            else:
                if member and member["role"] == "admin":
                    raise HTTPException(
                        409, "A group administrator cannot be removed here."
                    )
                changed = c.execute(
                    "DELETE FROM group_members WHERE group_id=? AND user_id=? AND role='member'",
                    (group_id, user_id),
                ).rowcount
            if changed:
                c.execute(
                    "INSERT INTO admin_membership_actions "
                    "(admin_id,user_id,group_id,action,created_at) VALUES (?,?,?,?,?)",
                    (
                        admin_id,
                        user_id,
                        group_id,
                        "add" if data.joined else "remove",
                        datetime.now(UTC).isoformat(),
                    ),
                )
            return {"joined": data.joined}

    @router.put("/books/{book_id}/moderation")
    def moderate(book_id: str, data: BookModeration, request: Request):
        with closing(db()) as c, c:
            c.execute("BEGIN IMMEDIATE")
            user = authorize(c, request)
            if not c.execute(
                "SELECT 1 FROM community_books WHERE book_id=? AND withdrawn=0",
                (book_id,),
            ).fetchone():
                raise HTTPException(404, "Publication is unavailable.")
            if data.hidden:
                result = c.execute(
                    "INSERT OR IGNORE INTO community_moderation VALUES (?)", (book_id,)
                )
            else:
                result = c.execute(
                    "DELETE FROM community_moderation WHERE book_id=?", (book_id,)
                )
            if result.rowcount:
                c.execute(
                    "INSERT INTO admin_actions (admin_id,book_id,action,created_at) VALUES (?,?,?,?)",
                    (
                        user,
                        book_id,
                        "hide" if data.hidden else "restore",
                        datetime.now(UTC).isoformat(),
                    ),
                )
            return {"hidden": data.hidden}

    return router
