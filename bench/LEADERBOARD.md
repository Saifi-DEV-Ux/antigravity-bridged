# Local model leaderboard

How well local models do the small, precisely specified coding tasks Claude delegates to them through Arcwright: 12 real tasks, each with an automatic acceptance check (see [README](README.md)). Every run is on the submitter's own machine.

Add yours: `npm run bench -- --model <id> --submit`, then open the link it prints (GitHub turns it into a pull request).

| Rank | Model | First try | Within follow-ups | Median per task | Hardware | Date |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | [`ollama:qwen3.5:9b`](results/ollama_qwen3.5_9b__rtx-4070-laptop-gpu-8188-mib.md) | 12/12 | 12/12 | 62 s | NVIDIA GeForce RTX 4070 Laptop GPU, 8188 MiB, 13th Gen Intel(R) Core(TM) i9-13900HX, 64 GB RAM, win32 | 2026-12-02 |
