#!/usr/bin/env python3
"""Synthesizes one narration with edge-tts and writes word-level timings.

The edge-tts command line (7.x) only writes one subtitle cue per sentence; the Python API can
return a time for every word. ShotFlow runs this helper with the Python that has edge-tts installed.

    edge_tts_words.py --voice zh-TW-HsiaoChenNeural --rate +0% --file text.txt \
        --write-media out.mp3 --write-words out.json

out.json: [{"text": "word", "startSec": 0.1, "endSec": 0.42}, ...]
"""
import argparse
import asyncio
import json
import sys


async def run(args):
    import edge_tts

    with open(args.file, encoding="utf-8") as handle:
        text = handle.read().strip()
    try:
        communicate = edge_tts.Communicate(text, args.voice, rate=args.rate, boundary="WordBoundary")
    except TypeError:
        # Releases before 7.1 have no `boundary` argument and report word boundaries by default.
        communicate = edge_tts.Communicate(text, args.voice, rate=args.rate)
    words = []
    with open(args.write_media, "wb") as media:
        async for chunk in communicate.stream():
            if chunk["type"] == "audio":
                media.write(chunk["data"])
            elif chunk["type"] == "WordBoundary":
                start = chunk["offset"] / 10_000_000
                words.append({"text": chunk["text"], "startSec": round(start, 3), "endSec": round(start + chunk["duration"] / 10_000_000, 3)})
    with open(args.write_words, "w", encoding="utf-8") as handle:
        json.dump(words, handle, ensure_ascii=False)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--voice", required=True)
    parser.add_argument("--rate", default="+0%")
    parser.add_argument("--file", required=True)
    parser.add_argument("--write-media", required=True)
    parser.add_argument("--write-words", required=True)
    parser.add_argument("--check-args", action="store_true", help="parse the arguments, print the rate and exit (used by the tests)")
    args = parser.parse_args()
    if args.check_args:
        print(args.rate)
        return
    try:
        asyncio.run(run(args))
    except Exception as err:  # the caller retries and falls back; it only needs the reason
        print(f"edge_tts_words: {type(err).__name__}: {err}", file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
