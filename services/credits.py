"""Credit ledger and cumulative rewards for uploads and likes."""

from datetime import UTC, datetime

PAGES_PER_REWARD = 5
UPLOAD_REWARD = 10
LIKES_PER_REWARD = 10
LIKE_REWARD = 5
SHARED_PAGES_PER_REWARD = 10
SHARED_PAGE_REWARD = 5
DOWNLOAD_PAGES_PER_REWARD = 10
DOWNLOAD_PAGE_REWARD = 5


def record_credit(connection, user_id, amount, activity, reference):
    connection.execute(
        "INSERT INTO credit_ledger (user_id, amount, activity, reference, created_at) "
        "VALUES (?,?,?,?,?) ON CONFLICT(user_id, activity, reference) DO NOTHING",
        (user_id, amount, activity, reference, datetime.now(UTC).isoformat()),
    )


def credit_balance(connection, user_id):
    return connection.execute(
        "SELECT COALESCE(SUM(amount), 0) FROM credit_ledger WHERE user_id = ?",
        (user_id,),
    ).fetchone()[0]


def credit_details(connection, user_id):
    ledger = connection.execute(
        "SELECT amount, activity, created_at FROM credit_ledger "
        "WHERE user_id = ? ORDER BY entry_id DESC LIMIT 50",
        (user_id,),
    ).fetchall()
    return {
        "balance": credit_balance(connection, user_id),
        "ledger": [dict(entry) for entry in ledger],
        "uploaded_pages": _upload_total(connection, user_id),
        "shared_pages": _shared_page_total(connection, user_id),
        "downloaded_pages": _download_total(connection, user_id),
        "received_likes": _like_total(connection, user_id),
        "demo_available": connection.execute(
            "SELECT 1 FROM credit_ledger WHERE user_id=? AND activity='demo_order' LIMIT 1",
            (user_id,),
        ).fetchone()
        is None,
        "rules": {
            "pages_per_reward": PAGES_PER_REWARD,
            "upload_reward": UPLOAD_REWARD,
            "shared_pages_per_reward": SHARED_PAGES_PER_REWARD,
            "shared_page_reward": SHARED_PAGE_REWARD,
            "download_pages_per_reward": DOWNLOAD_PAGES_PER_REWARD,
            "download_page_reward": DOWNLOAD_PAGE_REWARD,
            "likes_per_reward": LIKES_PER_REWARD,
            "like_reward": LIKE_REWARD,
        },
    }


def _upload_total(connection, user_id):
    return connection.execute(
        "SELECT COALESCE(SUM(page_count), 0) FROM credit_uploads WHERE user_id = ?",
        (user_id,),
    ).fetchone()[0]


def _like_total(connection, user_id):
    return connection.execute(
        "SELECT COUNT(*) FROM credit_likes WHERE owner_id = ?",
        (user_id,),
    ).fetchone()[0]


def _shared_page_total(connection, user_id):
    return connection.execute(
        "SELECT COUNT(*) FROM credit_shared_pages WHERE user_id=?",
        (user_id,),
    ).fetchone()[0]


def reward_shared_page(connection, user_id, file_id, page):
    """Count each source page once, even across notes, versions, and groups."""
    if not user_id or not file_id or page <= 0:
        return
    inserted = connection.execute(
        "INSERT OR IGNORE INTO credit_shared_pages VALUES (?,?,?)",
        (user_id, file_id, page),
    )
    if inserted.rowcount:
        total = _shared_page_total(connection, user_id)
        if total % SHARED_PAGES_PER_REWARD == 0:
            record_credit(
                connection,
                user_id,
                SHARED_PAGE_REWARD,
                "shared_pages",
                f"v2:{total // SHARED_PAGES_PER_REWARD}",
            )


def _download_total(connection, user_id):
    return connection.execute(
        "SELECT COALESCE(SUM(page_count),0) FROM credit_downloads WHERE user_id=?",
        (user_id,),
    ).fetchone()[0]


def reward_download(connection, user_id, book_id, page_count):
    if page_count <= 0:
        return 0
    inserted = connection.execute(
        "INSERT OR IGNORE INTO credit_downloads VALUES (?,?,?)",
        (user_id, book_id, page_count),
    )
    if not inserted.rowcount:
        return 0
    total = _download_total(connection, user_id)
    threshold = DOWNLOAD_PAGES_PER_REWARD
    earned = (
        total // threshold - (total - page_count) // threshold
    ) * DOWNLOAD_PAGE_REWARD
    if earned:
        record_credit(connection, user_id, earned, "downloaded_pages", book_id)
    return earned


def reward_upload(connection, user_id, fingerprint, pages):
    if not user_id or pages <= 0:
        return
    inserted = connection.execute(
        "INSERT OR IGNORE INTO credit_uploads VALUES (?,?,?)",
        (user_id, fingerprint, pages),
    )
    if inserted.rowcount:
        total = _upload_total(connection, user_id)
        milestones = total // PAGES_PER_REWARD
        earned = (milestones - (total - pages) // PAGES_PER_REWARD) * UPLOAD_REWARD
        if earned:
            record_credit(connection, user_id, earned, "pdf_pages", str(milestones))


def reward_like(connection, owner_id, item_type, item_id, liker_id):
    if owner_id == liker_id:
        return
    inserted = connection.execute(
        "INSERT OR IGNORE INTO credit_likes VALUES (?,?,?,?)",
        (owner_id, item_type, item_id, liker_id),
    )
    if inserted.rowcount:
        total = _like_total(connection, owner_id)
        if total % LIKES_PER_REWARD == 0:
            record_credit(
                connection, owner_id, LIKE_REWARD, "received_likes", str(total)
            )
