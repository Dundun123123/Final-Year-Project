"""HTML entry points for the local web application."""

from pathlib import Path

from fastapi import APIRouter
from fastapi.responses import FileResponse, RedirectResponse


def create_web_router(static: Path) -> APIRouter:
    router = APIRouter()

    @router.get("/")
    def home():
        return RedirectResponse("/main", status_code=307)

    def page_endpoint(filename):
        def page():
            return FileResponse(static / filename)

        return page

    pages = {
        "/main": "landing.html",
        "/login": "login.html",
        "/courses": "courses.html",
        "/profile": "profile.html",
        "/groups": "groups.html",
        "/app": "index.html",
        "/community": "community.html",
        "/admin": "admin.html",
    }
    for route, filename in pages.items():
        router.add_api_route(
            route, page_endpoint(filename), methods=["GET"], name=filename
        )
    return router
