#!/usr/bin/env python3
"""Import only explicitly approved CSV rows; dry-run is the default."""

from __future__ import annotations

import argparse
import csv
import json
import os
import re
import shutil
import subprocess
import sys
import unicodedata
from collections import Counter
from pathlib import Path
from urllib.parse import urlencode


ROOT = Path(__file__).resolve().parents[2]
DEFAULT_CSV = ROOT / "data" / "catalog" / "candidates.csv"
COLLECTIONS = {
    "Ethiopian Orthodox Heritage", "Church Fathers", "Orthodox Theology",
    "Spiritual Life and Asceticism", "Liturgy and Worship", "Saints and Hagiography",
    "Scripture and Biblical Studies", "Related Philosophy and Classics",
}
LANGUAGES = {"en", "am", "gez", "other"}


def normalize_identity(value: object) -> str:
    text = unicodedata.normalize("NFKD", str(value or "").strip().casefold())
    text = "".join(char for char in text if not unicodedata.combining(char))
    return " ".join(re.findall(r"[^\W_]+", text, flags=re.UNICODE))


def slugify(value: str) -> str:
    return "-".join(normalize_identity(value).split())


def parse_topics(value: str) -> list[str]:
    topics: dict[str, str] = {}
    for part in re.split(r"[|;\n]", value or ""):
        name = part.strip()
        if name:
            topics.setdefault(taxonomy_slug("topic", name), name)
    return list(topics.values())


def book_key(title: str, author: str) -> tuple[str, str]:
    return normalize_identity(title), normalize_identity(author)


def read_csv(path: Path) -> list[dict[str, str]]:
    with path.open("r", newline="", encoding="utf-8-sig") as stream:
        return [{key: (value or "").strip() for key, value in row.items() if key}
                for row in csv.DictReader(stream)]


def prepare_candidate(row: dict[str, str], line: int, creator_id: str,
                      existing_keys: set[tuple[str, str]], seen_keys: set[tuple[str, str]],
                      include_pending: bool = False) -> dict:
    """include_pending: also import pending rows; they are reviewed later in the admin dashboard."""
    status = row.get("approval_status", "").strip().casefold()
    name = row.get("title", "").strip()
    author = row.get("author", "").strip()
    base = {"csv_row": line, "title": name, "author": author}
    accepted = status == "approved" or (include_pending and status == "pending")
    if not accepted:
        label = {"pending": "skipped_pending", "rejected": "skipped_rejected"}.get(status, "skipped_unapproved")
        return {**base, "status": label, "reason": "Approval status is not approved."}
    errors = []
    if not name:
        errors.append("title is required")
    if not author:
        errors.append("author is required")
    language = row.get("language", "").strip().lower()
    # A pending row's blank language falls back to the database default ('en');
    # the admin corrects it in the Review Queue before approving.
    if language not in LANGUAGES and not (status == "pending" and not language):
        errors.append("language must be reviewed as en, am, gez, or other")
    if row.get("collection", "").strip() not in COLLECTIONS:
        errors.append("collection is missing or unrecognized")
    if not row.get("source_url", "").strip() or not row.get("external_work_id", "").strip():
        errors.append("source URL and external work ID are required")
    page_count = row.get("page_count", "").strip()
    if page_count:
        try:
            if int(page_count) < 0:
                errors.append("page_count cannot be negative")
        except ValueError:
            errors.append("page_count must be a whole number")
    if errors:
        return {**base, "status": "failed_validation", "reason": "; ".join(errors)}
    key = book_key(name, author)
    if key in existing_keys or key in seen_keys:
        return {**base, "status": "skipped_duplicate", "reason": "Normalized title and author already exist."}
    seen_keys.add(key)
    payload = {
        "title": name,
        "author_name": author,
        "verification_status": "unverified",
        "created_by": creator_id,
    }
    for csv_field, db_field in (("description", "description"), ("cover_url", "cover_url")):
        if row.get(csv_field, "").strip():
            payload[db_field] = row[csv_field].strip()
    if page_count:
        payload["page_count"] = int(page_count)
    if row.get("language", "").strip():
        payload["language"] = row["language"].strip().lower()
    return {
        **base,
        "status": "would_insert",
        "payload": payload,
        "collection": row["collection"].strip(),
        "tradition": row.get("tradition", "").strip(),
        "topics": parse_topics(row.get("topics", "")),
    }


def taxonomy_slug(kind: str, name: str) -> str:
    slug = slugify(name)
    return f"{kind}-{slug}" if kind in {"collection", "topic"} else slug


def find_taxonomy(name: str, rows: list[dict], category: str | None = None) -> dict | None:
    wanted = normalize_identity(name)
    for row in rows:
        if category is not None and row.get("category") != category:
            continue
        if normalize_identity(row.get("name")) == wanted:
            return row
    return None


def make_taxonomy_plan(candidate: dict, tags: list[dict], traditions: list[dict]) -> tuple[list[dict], list[str]]:
    operations: list[dict] = []
    errors: list[str] = []
    for category, label in [("collection", candidate["collection"]),
                            *(('topic', topic) for topic in candidate["topics"])]:
        slug = taxonomy_slug(category, label)
        existing = next((tag for tag in tags if tag.get("slug") == slug), None)
        if existing and existing.get("category") != category:
            errors.append(f"tag slug {slug!r} already exists with a different category")
        elif not existing and not find_taxonomy(label, tags, category):
            operations.append({"table": "tags", "name": label, "slug": slug, "category": category})
    tradition = candidate["tradition"]
    if tradition:
        slug = taxonomy_slug("tradition", tradition)
        existing = next((item for item in traditions if item.get("slug") == slug), None)
        if existing and normalize_identity(existing.get("name")) != normalize_identity(tradition):
            errors.append(f"tradition slug {slug!r} already belongs to another name")
        elif not existing and not find_taxonomy(tradition, traditions):
            operations.append({"table": "traditions", "name": tradition, "slug": slug})
    return operations, errors


def book_keys(rows: list[dict]) -> set[tuple[str, str]]:
    return {book_key(row.get("title", ""), row.get("author_name", ""))
            for row in rows if row.get("title") and row.get("author_name")}


def curl_quote(value: str) -> str:
    if "\n" in value or "\r" in value:
        raise ValueError("HTTP header/config values cannot contain newlines")
    return '"' + value.replace("\\", "\\\\").replace('"', '\\"') + '"'


class RestClient:
    """Small PostgREST client; secrets are passed on stdin, never argv or logs."""

    def __init__(self, base_url: str, service_key: str):
        self.base_url = base_url.rstrip("/")
        self.service_key = service_key
        self.curl = shutil.which("curl.exe") or shutil.which("curl")
        if not self.curl:
            raise RuntimeError("curl is required for Supabase HTTPS requests.")

    def request(self, method: str, table: str, params: dict | None = None,
                payload: dict | list | None = None, range_header: str | None = None):
        url = f"{self.base_url}/rest/v1/{table}"
        if params:
            url += "?" + urlencode(params)
        headers = [
            f"apikey: {self.service_key}",
            f"Authorization: Bearer {self.service_key}",
            "Accept: application/json",
        ]
        if range_header:
            headers.append(f"Range: {range_header}")
        if payload is not None:
            headers += ["Content-Type: application/json", "Prefer: return=representation"]
        config = [
            f"url = {curl_quote(url)}", f"request = {curl_quote(method)}",
            "silent", "show-error", "max-time = 40",
            *(f"header = {curl_quote(header)}" for header in headers),
        ]
        if payload is not None:
            config.append(f"data-binary = {curl_quote(json.dumps(payload, ensure_ascii=False))}")
        config.append('write-out = "\\n%{http_code}"')
        result = subprocess.run(
            [self.curl, "--config", "-"], input="\n".join(config),
            capture_output=True, text=True, encoding="utf-8", timeout=50, check=False,
        )
        if result.returncode:
            raise RuntimeError(f"Supabase request failed (curl exit {result.returncode}).")
        body, separator, status_text = result.stdout.rpartition("\n")
        try:
            status = int(status_text.strip())
        except ValueError as exc:
            raise RuntimeError("Supabase returned no HTTP status.") from exc
        if status < 200 or status >= 300:
            raise RuntimeError(f"Supabase returned HTTP {status} for {method} {table}.")
        if not body.strip():
            return []
        try:
            response = json.loads(body)
        except json.JSONDecodeError as exc:
            raise RuntimeError("Supabase returned invalid JSON.") from exc
        return response if isinstance(response, list) else [response]

    def select_all(self, table: str, select: str = "*") -> list[dict]:
        rows: list[dict] = []
        start, size = 0, 1000
        while True:
            batch = self.request("GET", table, {"select": select}, range_header=f"{start}-{start + size - 1}")
            rows.extend(batch)
            if len(batch) < size:
                return rows
            start += size

    def select_one(self, table: str, select: str, field: str, value: str) -> dict | None:
        rows = self.request("GET", table, {"select": select, field: f"eq.{value}", "limit": 2})
        return rows[0] if rows else None

    def insert_one(self, table: str, payload: dict) -> dict:
        rows = self.request("POST", table, payload=payload)
        if not rows:
            raise RuntimeError(f"Insert into {table} returned no row.")
        return rows[0]

    def insert_many(self, table: str, payload: list[dict]) -> None:
        if payload:
            self.request("POST", table, payload=payload)


def ensure_tag(client: RestClient, state: dict[str, list[dict]], name: str,
               category: str) -> str:
    slug = taxonomy_slug(category, name)
    row = next((item for item in state["tags"] if item.get("slug") == slug), None)
    if row:
        if row.get("category") != category:
            raise RuntimeError(f"Tag slug {slug!r} has a conflicting category.")
        return row["id"]
    row = find_taxonomy(name, state["tags"], category)
    if not row:
        row = client.insert_one("tags", {"name": name, "slug": slug, "category": category})
        state["tags"].append(row)
    return row["id"]


def ensure_tradition(client: RestClient, state: dict[str, list[dict]], name: str) -> str:
    slug = taxonomy_slug("tradition", name)
    row = find_taxonomy(name, state["traditions"])
    if row:
        return row["id"]
    row = next((item for item in state["traditions"] if item.get("slug") == slug), None)
    if row:
        raise RuntimeError(f"Tradition slug {slug!r} belongs to a different name.")
    row = client.insert_one("traditions", {"name": name, "slug": slug})
    state["traditions"].append(row)
    return row["id"]


def run_import(rows: list[dict[str, str]], client: RestClient, creator_id: str, apply: bool,
               include_pending: bool = False) -> list[dict]:
    books = client.select_all("books", "id,title,author_name")
    tags = client.select_all("tags", "id,name,slug,category")
    traditions = client.select_all("traditions", "id,name,slug")
    profile = client.select_one("profiles", "id,role", "id", creator_id)
    if not profile or profile.get("role") != "admin":
        raise RuntimeError("CATALOG_CREATOR_ID must identify an existing admin profile.")
    existing = book_keys(books)
    seen_csv: set[tuple[str, str]] = set()
    taxonomy_state = {"tags": tags, "traditions": traditions}
    results: list[dict] = []
    for line, row in enumerate(rows, start=2):
        plan = prepare_candidate(row, line, creator_id, existing, seen_csv, include_pending)
        if plan["status"] != "would_insert":
            results.append({key: value for key, value in plan.items() if key != "payload"})
            continue
        taxonomy_ops, taxonomy_errors = make_taxonomy_plan(plan, taxonomy_state["tags"], taxonomy_state["traditions"])
        if taxonomy_errors:
            results.append({"csv_row": line, "title": plan["title"], "author": plan["author"],
                            "status": "failed_taxonomy", "reason": "; ".join(taxonomy_errors)})
            continue
        plan["taxonomy_to_seed"] = taxonomy_ops
        if apply:
            try:
                for operation in taxonomy_ops:
                    created = client.insert_one(operation.pop("table"), operation)
                    if "category" in operation:
                        taxonomy_state["tags"].append(created)
                    else:
                        taxonomy_state["traditions"].append(created)
                collection_id = ensure_tag(client, taxonomy_state, plan["collection"], "collection")
                topic_ids = [ensure_tag(client, taxonomy_state, topic, "topic") for topic in plan["topics"]]
                tradition_id = ensure_tradition(client, taxonomy_state, plan["tradition"]) if plan["tradition"] else None
                created_book = client.insert_one("books", plan["payload"])
                existing.add(book_key(plan["title"], plan["author"]))
                client.insert_many("book_tags", [{"book_id": created_book["id"], "tag_id": collection_id},
                                                   *({"book_id": created_book["id"], "tag_id": tag_id} for tag_id in topic_ids)])
                if tradition_id:
                    client.insert_many("book_traditions", [{"book_id": created_book["id"], "tradition_id": tradition_id}])
                plan["status"] = "inserted"
            except Exception as exc:  # Keep other approved rows reportable; never compensate with destructive writes.
                plan["status"] = "failed_write"
                plan["reason"] = f"{type(exc).__name__}; inspect the database before rerunning this row."
            print(f"[row {line}/{len(rows) + 1}] {plan['status']}: {plan['title'][:70]}", file=sys.stderr, flush=True)
        results.append({key: value for key, value in plan.items() if key != "payload"})
    return results


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--csv", type=Path, default=DEFAULT_CSV)
    parser.add_argument("--apply", action="store_true", help="Write approved rows. Without this flag the importer is read-only.")
    parser.add_argument("--summary-only", action="store_true",
                        help="Print only the counts, not every record.")
    parser.add_argument("--include-pending", action="store_true",
                        help="Also import pending rows as unverified, to review in the admin dashboard. Rejected rows are still skipped.")
    args = parser.parse_args()
    try:
        rows = read_csv(args.csv)
    except (OSError, csv.Error) as exc:
        print(f"Could not read candidate CSV ({type(exc).__name__}).", file=sys.stderr)
        return 2
    base_url = os.environ.get("SUPABASE_URL") or os.environ.get("VITE_SUPABASE_URL")
    service_key = os.environ.get("SUPABASE_SERVICE_ROLE_KEY", "")
    creator_id = os.environ.get("CATALOG_CREATOR_ID", "")
    if not base_url or not service_key or not creator_id:
        print("Set SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and CATALOG_CREATOR_ID in the local environment.", file=sys.stderr)
        print("No credentials are read from CSV or printed; no database action was performed.", file=sys.stderr)
        return 2
    if not base_url.startswith("https://"):
        print("SUPABASE_URL must use HTTPS; no database action was performed.", file=sys.stderr)
        return 2
    print(f"Starting {'import' if args.apply else 'dry run'} of {len(rows)} CSV rows; checking the database...",
          file=sys.stderr, flush=True)
    try:
        client = RestClient(base_url, service_key)
        results = run_import(rows, client, creator_id, args.apply, args.include_pending)
    except Exception as exc:
        print(f"Importer preflight failed ({type(exc).__name__}: {exc}); no rows were processed.", file=sys.stderr)
        return 3
    counts = Counter(row["status"] for row in results)
    report = {"mode": "apply" if args.apply else "dry-run", "counts": counts}
    if not args.summary_only:
        report["records"] = results
    else:
        report["problems"] = [row for row in results if row["status"].startswith("failed")][:20]
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 1 if any(status.startswith("failed") for status in counts) else 0


if __name__ == "__main__":
    raise SystemExit(main())
