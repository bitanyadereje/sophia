import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import remove_imported_books as remover


def matches(row, column, condition):
    op, _, value = condition.partition(".")
    cell = row.get(column)
    if op == "eq":
        return cell == value
    if op == "like":
        return str(cell).startswith(value.rstrip("*"))
    if op == "in":
        return cell in value.strip("()").split(",")
    if op == "gte":
        return str(cell) >= value
    raise AssertionError(f"unsupported filter {condition}")


class FakeDb:
    """Minimal PostgREST stand-in with ON DELETE CASCADE from books and tags."""

    def __init__(self, tables):
        self.tables = tables
        self.deletes = []

    def request(self, method, table, params=None, payload=None, range_header=None):
        filters = {k: v for k, v in (params or {}).items() if k != "select"}
        rows = [r for r in self.tables.get(table, []) if all(matches(r, c, f) for c, f in filters.items())]
        if method == "GET":
            start, end = (int(x) for x in range_header.split("-")) if range_header else (0, len(rows))
            return rows[start:end + 1]
        if method == "DELETE":
            self.deletes.append(table)
            ids = {r["id"] for r in rows}
            self.tables[table] = [r for r in self.tables[table] if r["id"] not in ids]
            key = {"books": "book_id", "tags": "tag_id", "traditions": "tradition_id"}[table]
            for name, other in self.tables.items():
                self.tables[name] = [r for r in other if r.get(key) not in ids]
            return []
        raise AssertionError(method)


def sample_db(review_on_imported=False):
    return FakeDb({
        "books": [{"id": "original"}, {"id": "imp1"}, {"id": "imp2"}],
        "tags": [
            {"id": "t-col", "slug": "collection-church-fathers", "category": "collection"},
            {"id": "t-topic", "slug": "topic-history", "category": "topic"},
            {"id": "t-shared", "slug": "topic-bible", "category": "topic"},
            {"id": "t-app", "slug": "philosophy", "category": "discussion_topic"},
        ],
        "book_tags": [
            {"book_id": "imp1", "tag_id": "t-col"}, {"book_id": "imp2", "tag_id": "t-col"},
            {"book_id": "imp1", "tag_id": "t-topic"}, {"book_id": "imp2", "tag_id": "t-shared"},
            {"book_id": "original", "tag_id": "t-app"},
        ],
        "discussion_post_tags": [{"post_id": "p1", "tag_id": "t-shared"}],
        "review_tags": [],
        "discussion_posts": [{"id": "thread1", "book_id": "imp1"}],
        "reviews": [{"id": "r1", "book_id": "imp1"}] if review_on_imported else [],
        "notes": [], "library_books": [], "reading_path_books": [],
        "traditions": [
            {"id": "tr-old", "created_at": "2026-11-01T00:00:00Z"},
            {"id": "tr-new", "created_at": "2026-12-12T22:40:00Z"},
        ],
        "book_traditions": [{"book_id": "imp1", "tradition_id": "tr-new"}],
    })


class RemoveImportedTests(unittest.TestCase):
    def test_plan_finds_only_imported_books_and_unused_import_tags(self):
        plan = remover.plan_removal(sample_db(), "2026-12-12")
        self.assertEqual(plan["book_ids"], ["imp1", "imp2"])
        self.assertEqual(plan["tag_ids"], ["t-col", "t-topic"])  # t-shared is used by a discussion
        self.assertEqual(plan["tradition_ids"], ["tr-new"])  # tr-old predates the import
        self.assertEqual(plan["discussion_posts"], 1)
        self.assertEqual(sum(plan["user_content"].values()), 0)

    def test_planning_never_deletes(self):
        db = sample_db()
        remover.plan_removal(db, "2026-12-12")
        self.assertEqual(db.deletes, [])

    def test_apply_keeps_original_book_and_shared_tag(self):
        db = sample_db()
        remover.apply_removal(db, remover.plan_removal(db, "2026-12-12"))
        self.assertEqual([b["id"] for b in db.tables["books"]], ["original"])
        self.assertEqual(sorted(t["id"] for t in db.tables["tags"]), ["t-app", "t-shared"])
        self.assertEqual([t["id"] for t in db.tables["traditions"]], ["tr-old"])

    def test_user_content_is_reported(self):
        plan = remover.plan_removal(sample_db(review_on_imported=True), "2026-12-12")
        self.assertEqual(plan["user_content"]["reviews"], 1)


if __name__ == "__main__":
    unittest.main()
