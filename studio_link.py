"""Local tool for an agent in a separate chat. No server or provider calls."""
import argparse
import base64
import io
import wave
import json
import os
from pathlib import Path
import sys
import tempfile
import time


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def state(folder):
    data = read(folder / "state.json")
    if abs(time.time() - data["updated"] / 1000) > 12:
        raise ValueError("Stale connection. Check TEMPU and reconnect Studio Link.")
    return data


def propose(folder, snapshot, plan):
    if not snapshot["ready"]:
        raise ValueError("Pause playback, close the dialog and review any pending take.")
    if plan.get("revision") != snapshot["revision"]:
        raise ValueError("Score changed. Review the new state before proposing.")
    if not plan.get("message") or not (plan.get("edits") or plan.get("audio")):
        raise ValueError("Supply a message and score edits.")
    plan["session"] = snapshot["session"]
    data = json.dumps(plan).encode()
    if len(data) > 8000000:
        raise ValueError("Proposal exceeds 8 MB.")
    # Close the temporary file before linking it on Windows.
    fd, name = tempfile.mkstemp(dir=folder)
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        # A second writer must not overwrite an unconsumed edit.
        os.link(name, folder / "proposal.json")
    finally:
        os.unlink(name)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--review", action="store_true", help="Use TEMPU Review")
    parser.add_argument("action", choices=["state", "score", "propose", "receipt", "hum", "excerpt"])
    parser.add_argument("--track", type=int)
    parser.add_argument("--wav", type=Path)
    args = parser.parse_args()
    app = "TEMPU Review" if args.review else "TEMPU"
    if sys.platform == "win32":
        folder = Path(os.environ["APPDATA"]) / app / "Studio Link"
    else:
        folder = Path.home() / "Library/Application Support" / app / "Studio Link"
    snap = state(folder)
    action = args.action
    if action == "propose":
        plan = json.load(sys.stdin)
        if args.wav:
            with wave.open(str(args.wav), "rb") as src:
                if src.getparams()[:3] != (2, 2, 44100) or not 4410 <= src.getnframes() <= 1323000:
                    raise ValueError("Use stereo 44.1 kHz PCM16 WAV, 0.1–30 seconds.")
                b = io.BytesIO()
                with wave.open(b, "wb") as dst:
                    dst.setparams(src.getparams())
                    dst.writeframes(src.readframes(src.getnframes()))
            plan["audio"]["wav"] = base64.b64encode(b.getvalue()).decode()
        propose(folder, snap, plan)
        print("Submitted for preview. Check receipt, then ask the musician to listen.")
        return
    if action in ("hum", "excerpt"):
        if not snap.get(action):
            raise ValueError("No shared take. Ask the musician to share audio in TEMPU.")
        print(folder / (action + ".wav"))
        return
    if action == "state":
        snap.pop("session")
        result = snap
    else:
        result = read(folder / (action + ".json"))
        if action == "score":
            if args.track is not None:
                result = result["tracks"][args.track]
            if state(folder)["revision"] != snap["revision"]:
                raise ValueError("Score changed while reading. Try again.")
    print(json.dumps(result, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, TypeError, IndexError) as error:
        sys.exit("Studio Link: " + str(error))
