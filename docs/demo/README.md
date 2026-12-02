# Hauntproof demo video

**[▶ hauntproof-demo.mp4](hauntproof-demo.mp4)** · 2:18 · 1920×1080 · H.264 + AAC · 39 MB

https://github.com/user-attachments/assets/1b8bd977-a4d8-4f4d-939c-cad5024a9d56

The player above is a 720p copy (under GitHub's 10 MB attachment limit). The full 1080p file is [`hauntproof-demo.mp4`](hauntproof-demo.mp4).

Links: [inline player](https://github.com/user-attachments/assets/1b8bd977-a4d8-4f4d-939c-cad5024a9d56) · [1080p file in the repo](https://github.com/Dhruv-Mishra-dm/hauntproof/raw/main/docs/demo/hauntproof-demo.mp4)

## Chapters

| Time | Chapter |
|---|---|
| 0:00 | Cold open: lights flipping while every automation looks fine |
| 0:08 | 01 · The problem: two rules meet through the room |
| 0:22 | 02 · The counterfactual: room physics off, the lux loop disappears; on, it returns |
| 0:31 | 03 · The Frankenstein build: six parts that were never meant to meet |
| 0:40 | 04 · The séance: 300 seeded sequences, two ghosts, replay to flip 11, the hallway phantom |
| 1:06 | 05 · The exorcism: the `for:` delay leaves the ghost in place; the hysteresis band gives no violation in bound |
| 1:28 | 06 · The evidence: agrees with real Home Assistant on the 4 scenarios we tested |
| 1:41 | 07 · Built with Kiro: specs, steering, hooks, the semantics-auditor agent, a live `pnpm golden` run |
| 2:04 | 08 · Deterministic: same seed, same trace |
| 2:10 | 09 · Your house |

## How it was made

- **Footage:** a real screen recording of the production build in Chrome at 1920×1080, Hollow House sample, seed 42. Every ghost, verdict and count on screen is the app's own output. The Kiro panels show files from this repository, and the `pnpm golden` run is real command output (51/51).
- **Evidence panel:** drawn from the committed `validation/summary.json` and `validation/results/s1/run-2/comparison.json`.
- **Narration:** a synthetic voice, Kokoro-82M (Apache-2.0, voice `af_heart`), generated offline.
- **Music and sound effects:** generated for this video; no third-party samples.
- **Edit:** zooms, captions and callouts were added in post. Some stretches of the recording play faster than real time, for example the 1,205-step replay.

What the video shows is bounded the same way the app is: "no violation" means none in the stated search bound, under the stated assumptions. See the [main README](../../README.md#limits-and-assumptions).
