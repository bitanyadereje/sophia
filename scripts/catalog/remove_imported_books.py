#!/usr/bin/env python3
"""Remove books added by import_books.py, plus the tags/traditions it created.

Imported books are recognised by their link to a `collection-*` tag
(category `collection`), which only the importer creates. Books added through
the app have no such tag and are never touched.

Dry-run is the default. Deleting a book cascades in the database to its tag
links, discussion threads, reviews, notes, library entries and reading-path
stops, so the script refuses to delete if any imported book has user content
(reviews, notes, library entries or reading-path stops).
"""

from __future__ import annotations

import argparse
import os
import sys

from import_books import RestClient

CHUNK = 80  # ids per `in.(...)` filter, keeps URLs short
USER_CONTENT_TABLES = ("reviews", "notes", "library_books", "reading_path_books")
TAG_LINK_TABLES = ("book_tags", "discussion_post_tags", "review_tags")
DEFAULT_TRADITIONS_SINCE = "2026-12-12"


def chunks(items: list[str], size: int = CHUNK):
    for start in range(0, len(items), size):
        yield items[start:start + size]


def in_filter(ids: list[str]) -> str:
    return "in.(" + ",".join(ids) + ")"


def fetch_all(client, table: str, select: str, filters: dict | None = None) -> list[dict]:
    rows: list[dict] = []
    start, size = 0, 1000
    while True:
        batch = client.request("GET", table, {"select": select, **(filters or {})},
                               range_header=f"{start}-{start + size - 1}")
        rows.extend(batch)
        if len(batch) < size:
            return rows
        start += size


def fetch_by_ids(client, table: str, select: str, column: str, ids: list[str]) -> list[dict]:
    rows: list[dict] = []
    for part in chunks(sorted(ids)):
        rows.extend(fetch_all(client, table, select, {column: in_filter(part)}))
    return rows


def delete_by_ids(client, table: str, ids: list[str]) -> None:
    for part in chunks(sorted(ids)):
        client.request("DELETE", table, {"id": in_filter(part)})


def plan_removal(client, traditions_since: str) -> dict:
    collection_tags = fetch_all(client, "tags", "id", {"category": "eq.collection", "slug": "like.collection-*"})
    collection_tag_ids = [tag["id"] for tag in collection_tags]
    links = fetch_by_ids(client, "book_tags", "book_id", "tag_id", collection_tag_ids) if collection_tag_ids else []
    book_ids = sorted({link["book_id"] for link in links})
    imported = set(book_ids)

    user_content = {table: len(fetch_by_ids(client, table, "book_id", "book_id", book_ids)) if book_ids else 0
                    for table in USER_CONTENT_TABLES}
    threads = len(fetch_by_ids(client, "discussion_posts", "id", "book_id", book_ids)) if book_ids else 0

    # Import-created tags that nothing outside the imported books still uses.
    candidate_tags = [tag for tag in fetch_all(client, "tags", "id,slug", {"category": "in.(collection,topic)"})
                      if tag["slug"].startswith(("collection-", "topic-"))]
    tag_ids = [tag["id"] for tag in candidate_tags]
    still_used: set[str] = set()
    for table in TAG_LINK_TABLES:
        select = "tag_id,book_id" if table == "book_tags" else "tag_id"
        for row in fetch_by_ids(client, table, select, "tag_id", tag_ids) if tag_ids else []:
            if table != "book_tags" or row["book_id"] not in imported:
                still_used.add(row["tag_id"])
    orphan_tags = sorted(set(tag_ids) - still_used)

    # Traditions created since the import that no remaining book uses.
    new_traditions = fetch_all(client, "traditions", "id", {"created_at": f"gte.{traditions_since}"})
    tradition_ids = [row["id"] for row in new_traditions]
    used_traditions = {row["tradition_id"]
                       for row in (fetch_by_ids(client, "book_traditions", "tradition_id,book_id",
                                                "tradition_id", tradition_ids) if tradition_ids else [])
                       if row["book_id"] not in imported}
    orphan_traditions = sorted(set(tradition_ids) - used_traditions)

    return {"book_ids": book_ids, "user_content": user_content, "discussion_posts": threads,
            "tag_ids": orphan_tags, "tradition_ids": orphan_traditions}


def apply_removal(client, plan: dict) -> None:
    delete_by_ids(client, "books", plan["book_ids"])
    delete_by_ids(client, "tags", plan["tag_ids"])
    delete_by_ids(client, "traditions", plan["tradition_ids"])


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--apply", action="store_true", help="Delete. Without this flag nothing is changed.")
    parser.add_argument("--traditions-since", default=DEFAULT_TRADITIONS_SINCE,
                        help="Only remove unused traditions created on/after this date (YYYY-MM-DD).")
    args = parser.parse_args()

    base_url = os.environ.get("SUPABASE_URL") or os.environ.get("VITE_SUPABASE_URL")
    service_key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
    if not base_url or not service_key:
        print("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY; nothing was changed.", file=sys.stderr)
        return 2
    if not base_url.startswith("https://"):
        print("SUPABASE_URL must use HTTPS; nothing was changed.", file=sys.stderr)
        return 2

    try:
        client = RestClient(base_url, service_key)
        print("Finding imported books...", file=sys.stderr, flush=True)
        plan = plan_removal(client, args.traditions_since)
    except Exception as exc:
        print(f"Preflight failed ({type(exc).__name__}: {exc}); nothing was changed.", file=sys.stderr)
        return 3

    print(f"Imported books to remove:     {len(plan['book_ids'])}")
    print(f"  their discussion posts:     {plan['discussion_posts']} (removed with the books)")
    for table, count in plan["user_content"].items():
        print(f"  user {table + ':':22}{count}")
    print(f"Unused import tags to remove: {len(plan['tag_ids'])}")
    print(f"Unused traditions to remove:  {len(plan['tradition_ids'])}")

    if any(plan["user_content"].values()):
        print("\nRefusing: some imported books have user content that would be deleted with them.",
              file=sys.stderr)
        return 4
    if not args.apply:
        print("\nDry run: nothing was changed.")
        return 0

    try:
        apply_removal(client, plan)
    except Exception as exc:
        print(f"Removal stopped ({type(exc).__name__}: {exc}). Rerun to finish; it only "
              "removes what is still there.", file=sys.stderr)
        return 1
    print("\nRemoved.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
