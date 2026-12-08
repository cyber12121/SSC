# CGL-APP

## Bank Corner

The user supplies Testbook JSON. Handle classification, checking and integration for them. Keep banking independent of SSC. Do not add an upload screen. Preserve existing papers, IDs, question order, saved attempts and unrelated edits.

### Low-credit workflow

1. Run the local importer first. From the project root use `npm run bank:import -- "PATH_TO_EXPORT" stable-paper-id EXPECTED_COUNT`. Use exam, stage, date and shift in new IDs. Confirm the expected count from paper metadata or the user’s stated pattern. Never use the observed count just to pass validation.
2. Read the short console summary and `scratch/bank/<id>/exceptions.json`. Avoid dumping raw exports, full solutions, image URLs or base64 into model context. Inspect only flagged rows, one representative per shared set where appropriate. Use bounded output. No paid API is needed for routine imports.
3. Use `src/data/bank-syllabus.json` as the topic vocabulary. Check suggested labels by group in review.json. Treat rule matches as suggestions. Distinguish puzzle types, seating layouts, DI formats and RC skills. Preserve every shared passage with its questions. Put corrections in sibling labels.json as a JSON object mapping a group hash or individual question key to ["Exact syllabus topic","Subtopic"]. Individual keys take precedence. Add reusable rules and tests for repeated patterns. Published questions supply exact-match labels on future runs.
4. Rerun the same command. Check section totals, five distinct options, answer letters, duplicates, solutions, tables, math symbols and image placement. Never invent missing choices, scores, images or answers. Report incomplete exports clearly. Keep unresolved papers in scratch. A clean report checks structure, not factual correctness.
5. For a requested import, append `--publish` once checks pass. This adds a local paper to src/data/bank-papers. It does not deploy. Bank Corner discovers these files automatically. Never overwrite an existing ID or reorder an existing paper without handling attempt migration. Keep source exports and review files out of the app.
6. Store original figures under public/bank/images using the included localizer. Embedded raster images and supported Testbook URLs become local references. Verify files open, shared images are reused, and no remote or inline image payload remains. Preserve original charts and tables. Avoid hardcoded paper-specific values in shared rendering.
7. Run `node --test bank-import.test.mjs`, `npm run lint` and check the changed files. For UI changes check full-paper, section and subtopic practice, passage scrolling and review where possible. Report counts, exceptions and verification limitations briefly.

### Interface

Keep the compact full-screen Testbook layout, independently scrolling passage and answer panels, collapsible question palette and fixed navigation. Keep answers hidden during attempts. No fabricated peer statistics.
