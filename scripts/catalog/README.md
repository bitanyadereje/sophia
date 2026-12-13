# Sophia catalog review workflow

This workflow discovers bibliographic candidates, writes a human-review CSV, and provides a repeatable importer for the existing Supabase tables. It does not import book text. It does not create tables or migrations.

## 1. Discover candidates

Open Library Search API is queried across all eight Sophia collections. The script requests up to 25 work results for each of four searches per collection, waits between requests, sends an identifying User-Agent, and keeps only one row per Open Library work ID. Set `OPEN_LIBRARY_CONTACT` to a contact email or phone locally before running it. Do not put credentials in this CSV or README.

```powershell
$env:OPEN_LIBRARY_CONTACT = 'your-contact@example.org'
python scripts/catalog/discover_books.py
```

The output is `data/catalog/candidates.csv` and `data/catalog/discovery_report.md`. The script refuses to replace an existing CSV because it may contain human edits. Back up edits before deliberately using `--force`.

All candidates begin with `approval_status=pending`. Review the title, author, edition/work identity, language, collection, tradition, and topics. Change a row to exactly `approved` only after reviewing it; leave or mark unsuitable rows `rejected`. If language is missing or ambiguous, choose one of `en`, `am`, `gez`, or `other`. Raw Open Library language codes remain in the extra `source_language` column. Topics are separated with ` | `; traditions are a single value. Classification is deliberately conservative, and uncertain traditions remain blank.

Search results do not reliably include descriptions. The script leaves missing descriptions, covers, years, page counts, or subjects blank. A cover URL is formed from an Open Library cover ID only when one is present. The CSV preserves source URLs and work IDs because Sophia's `books` table has no columns for those values or publication year.

Open Library's API guidance asks applications to identify themselves and warns against using the API as a bulk metadata backend. This workflow uses batched Search API responses, a conservative request pace, and no per-book detail/contents scraping. For a larger recurring catalog acquisition, Open Library directs users to its bulk data options or to contact the project.

## 2. Dry-run import

The importer requires an environment-provided service-role key because normal client RLS permits reading only verified books (or a user's own submissions) and grants no `book_tags` or `book_traditions` insert policy. It also requires `CATALOG_CREATOR_ID`, the UUID of an existing admin profile, so imported unverified books remain visible to that catalog owner under the current books SELECT policy. Never put the service-role key in frontend code, CSVs, this README, or command-line arguments.

Provide `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and `CATALOG_CREATOR_ID` using your local secret manager or private shell environment. The importer passes the key to curl over stdin, never prints it, and uses TLS verification. It does not read `.env.local` or any `.env` file.

```powershell
python scripts/catalog/import_books.py
```

Dry-run is the default. It reads the complete books and taxonomy tables, checks for duplicates by normalized title and author, checks the creator profile, validates approved rows, plans taxonomy records, and prints insert/skip/failure results without issuing POST requests.

The importer never updates or deletes a book. It inserts `verification_status=unverified` and uses the CSV collection/tradition/topics through `book_tags` and `book_traditions`. It stores only fields present in the existing `books` schema. Collection and topic tags use distinct categories and prefixed slugs; existing taxonomy rows are reused when safe and never overwritten. A conflicting slug is reported as a row failure.

Only after you review the CSV and explicitly decide to write should you run:

```powershell
python scripts/catalog/import_books.py --apply
```

Do not run that command as part of verification. The script processes approved rows serially, so a later run skips books already inserted by normalized title and author. There is no unique title/author constraint in the existing database; concurrent external book inserts can still race this check. A failed relationship write can leave a newly inserted book without all taxonomy links; the importer reports this and does not attempt destructive rollback. Inspect the row and database before any retry.

## Alternative: review in the admin dashboard

Instead of approving rows in the CSV, you can import every non-rejected row and review them in the app:

```powershell
python scripts/catalog/import_books.py --include-pending          # dry run
python scripts/catalog/import_books.py --include-pending --apply  # write
```

Pending rows are inserted as `unverified`, so ordinary users cannot see them. A pending row with a blank language gets the database default (`en`); correct it in the dashboard. Rows marked `rejected` in the CSV are still skipped, and rows without an author fail validation.

Then open the Admin Dashboard's Review Queue. Edit each book if needed (language, cover, description), then approve or reject it. Approving publishes the book.

## Removing an import

To undo an import, run:

```powershell
powershell -ExecutionPolicy Bypass -File scripts\catalog\run_remove.ps1
```

It asks for the secret key, previews, and deletes only after you type `yes`. It removes every book linked to a `collection-*` tag (only the importer creates those), then the `collection-*`/`topic-*` tags and the recently created traditions that nothing else uses. Books added through the app are not touched.

Deleting a book also deletes its tag links, discussion threads, reviews, notes, library entries and reading-path stops (`ON DELETE CASCADE`). The script refuses to run if any imported book has reviews, notes, library entries or reading-path stops. There is no undo.

## Trigger behavior

The `books_create_thread` trigger (migration `20261128062851_book_status_rules.sql`) creates a book's root discussion thread only when the book is inserted as, or changed to, `verified`. Importing unverified books creates no threads; approving them in the dashboard does.

`created_by` must be an admin profile so the imported unverified rows are owned by a catalog admin. Admins can read all books through the `Admins read books` policy.
