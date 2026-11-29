# Demo GIF script

The GIF is optional and not committed. Record it against a local seeded replay build (`AI_PROVIDER=replay`, see the README quick start), at 1280x800, light theme, under 5 MB, around 30 seconds. The live deployment is private, so do not record it.

1. Dashboard (`/`): pause on the MRR at risk tile and the "Synthetic data" and replay badges. Change `k` in the URL once to show expected saved revenue update.
2. Open the top at-risk account. Show the contribution drivers and the evidence tickets.
3. Click the cited summary action. Show the streamed answer with ticket citations; click one citation.
4. Go to Ask. Click a curated question; show tool calls streaming, the answer, and the query log.
5. Ask for a ground-truth table (for example "show account_truth"). Show the refusal.
6. Toggle dark mode, then open `/evals` and scroll to the scores and the red-team tables.

Recording tip: Playwright with `recordVideo`, then convert with ffmpeg at 10 fps, 960px wide.
