# Notes for Claude

## Security rules are TRANSITIONAL — never replace them

`firestore.rules` in this repo is a copy of the **live** rules. They are
transitional: one database serves both the older app (still in use) and this
new version. Every block marked `TRANSITIONAL` keeps the older app working.

Until the owner explicitly says **"remove transitions"**:

- Never replace or rewrite `firestore.rules` (or `storage.rules`) wholesale,
  and never drop, tighten or "clean up" a `TRANSITIONAL` block.
- A new feature's rules are **added** as new blocks (and, if needed, new
  helper functions or entries in the catch-all's exclusion list). Nothing
  that already exists gets stricter.
- Before any rules change, compare against the live rules (ask the owner to
  paste them from the Firebase console if this file may be out of date), and
  list exactly what is added.
- Don't deploy rules or functions without the owner's go-ahead. The owner
  deploys them. When deploying functions, answer **No** if the CLI offers to
  delete functions missing from the code: the older app may still call them.
