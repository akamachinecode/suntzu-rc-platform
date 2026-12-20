---
name: coe-docs
description: Produces a project document as a PDF with the standard name and version and uploads it to the Center of Excellence (CoE) in Ulises, Itaca's internal platform, where every project's documents live. Use when a document is ready to share (a user manual, a functional document, a runbook, a proposal, a review), when a new version of one is needed, or for "upload it to the CoE", "súbelo al CoE", "sube la documentación a Ulises", "nueva versión del documento".
---

# CoE documents

Every project document that people outside the repository read lives in **Ulises → CoE** (https://ulises.itacatech.com). Nothing outside it: no attachments in Slack, no loose Word files, no other platform as the "official" copy. Slack only gets a message with the link to the CoE.

The repository's own docs (`docs/SYSTEM.md`, `docs/bits/`, `docs/OPERATIONS.md`) stay in the repository, updated in the same pull request as each change (`AGENTS.md`, "Documentation"). This skill is for the documents a client, a manager or a user reads.

## 1. Which documents

Only the ones that apply:

| Type                | Code  | What it is                                                           |
| ------------------- | ----- | -------------------------------------------------------------------- |
| Functional document | `FUN` | What is built, what it's for, users and roles, integrations          |
| User manual         | `MAN` | How to use it, step by step, with real screenshots                   |
| Runbook             | `RUN` | How it's run, deployed, recovered and backed up                      |
| Backup              | `BKP` | Where the copy of the code or configuration is and how to restore it |
| Integration         | `INT` | Flows between systems (APIs, synchronisers)                          |
| EDI                 | `EDI` | EDI exchange with trading partners                                   |
| Plan                | `PLN` | A work or rollout plan                                               |
| Proposal            | `PRP` | A proposal for the client or management to decide on                 |
| Review              | `REV` | A technical, risk or go-live review                                  |
| Technical note      | `TEC` | A short note on one topic                                            |

Another type takes three letters; add it to this table in the stack.

## 2. File name

```
COE-<PROJECT>-<TYPE>-<NNN> · <Title> · v<X.Y> · <YYYY-MM-DD>.pdf
```

- `<PROJECT>`: the project's short code, 2 or 3 letters, one the CoE doesn't use yet (ask Itaca which are taken). Record it in `docs/coe-index.md`.
- `<NNN>`: the document's number within its type (`001`, `002`…). **It doesn't change between versions.**
- `<Title>`: short, in the document's language, without accents or unusual characters where possible.
- `v<X.Y>` and the date it's produced.

Example: `COE-AB-MAN-001 · User manual · v1.0 · 2026-11-30.pdf`

## 3. Versions

The CoE **has no version field**: each upload is a separate document, so the version is in the name.

- First version: `v1.0`. Fixes or additions: `v1.1`, `v1.2`… A big change (new structure or scope): `v2.0`.
- **Never delete the previous version.** Upload the new one beside it; the old one is the history. Delete a document only if it was uploaded by mistake or holds something it shouldn't.

## 4. Format

- **PDF**, letter size. Ulises reads PDF, DOCX, XLSX and PPTX for its search; PDF looks right on any device.
- Manuals have **real screenshots** of the system, with test data.
- Written in Markdown in the repository: convert it (for example `pandoc`) and check the result. Written in a docs tool: export to PDF, letter size, and check the pictures are inside.

## 5. Before uploading: what must not be in it

**Every Ulises role can read the CoE, including `cliente`.** Check the document has NONE of:

- Passwords, tokens, API keys, certificates, connection strings, webhook URLs.
- Personal data of the client or its customers (addresses, phone numbers, real order amounts).
- Anything about one client that another client shouldn't see.

A document that's internal only (for example a risk review with a client's open problems) **is not uploaded** until the CoE can limit documents by client or role. Tell Itaca engineering instead.

## 6. Uploading

### The vendor

Documents go on a **vendor** card in the CoE (one per maker or platform). If the project has none: Ulises → **Admin** → side menu **Clients** → **CoE** → **+ NEW VENDOR**, with a name, a category and a logo.

### By hand (anyone with the `coeUpload` permission: admin, cto, pmo, tecnico, support, controlling)

1. Ulises → **Admin** → **Clients** → **CoE**.
2. On the vendor's card, **+ UPLOAD** and choose **one** PDF: the button takes one file at a time.
3. Repeat for each document. The card's "Documents · N" goes up with each.

### By an agent

- Use the person's own browser with their Ulises session open (Claude in Chrome). A browser that isn't theirs is stopped by Cloudflare Turnstile at sign-in. Never type their password.
- Find the file input behind the vendor's **+ Upload** button and upload each PDF on its own, a few seconds apart.
- **Never** write to Ulises's database or its S3 bucket directly, from a server or anywhere else: it skips the audit and can break everyone's list of documents.
- Don't force a reload when the page warns about unsaved changes.

### Checking

1. Each upload makes four requests, all **200**: `POST /coe/uploads` → `PUT` to S3 (`coe/<vendor>/…`) → `PUT /org-settings/coe_docs` → `POST /coe/index`.
2. Open Ulises in **a new tab** (it loads from the server) and check the card shows the expected number of documents.
3. Close the tabs used. If one asks to confirm leaving, tell the person to close it **without saving**: it holds an old copy of the data and could undo later changes.

## 7. After uploading

- Post in Slack with the link to the CoE and the list of documents and versions. **No attachments.**
- Keep `docs/coe-index.md` in the repository up to date (create it the first time):

  ```markdown
  # This project's documents in Ulises's CoE

  Vendor: **<vendor name>**. Project code: `<PROJECT>`.

  | Code           | Title       | Version | Date       |
  | -------------- | ----------- | ------- | ---------- |
  | COE-AB-MAN-001 | User manual | v1.0    | 2026-11-30 |
  ```

- The PDFs are **not committed**: the copy that counts is the CoE's.

## Known limits of the CoE (30 November 2026)

No version field or "current version" mark; one file per upload; every role can read it, `cliente` included. When Ulises fixes one, update this skill in the stack.
