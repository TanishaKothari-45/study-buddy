"""
Monthly: download the latest Vision IAS current affairs booklet and send its
text to the Convex current affairs library (library/intake:ingestDocument).

Runs in GitHub Actions (.github/workflows/library-vision-monthly.yml) because
the download needs a real browser, which Convex can't run.

Needs CONVEX_DEPLOY_KEY (production deploy key) in the environment.
Cards from this booklet are rewritten in our own words, marked as a coaching
source, and an official card on the same item always wins in search.
"""
import datetime
import json
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "backend"))

from backend.app.utils.current_affairs_downloader import download_latest_visionias_workbook  # noqa: E402

BATCH_CHARS = 100_000  # text sent per Convex call (keeps command-line arguments small)


def pdf_text(path: str) -> str:
    import fitz  # PyMuPDF

    with fitz.open(path) as doc:
        return "\n".join(page.get_text() for page in doc)


def main() -> None:
    out_dir = ROOT / "tmp_vision"
    pdf = download_latest_visionias_workbook(download_dir=str(out_dir), extract_sections=False)
    text = pdf_text(pdf)
    if len(text) < 5000:
        raise SystemExit(f"Booklet text looks empty ({len(text)} chars) - not sending.")
    name = Path(pdf).stem
    today = datetime.date.today()
    month_start = (today.replace(day=1) - datetime.timedelta(days=1)).replace(day=1).isoformat()
    batches = [text[i : i + BATCH_CHARS] for i in range(0, len(text), BATCH_CHARS)]
    print(f"{name}: {len(text)} chars in {len(batches)} batches")
    for n, batch in enumerate(batches, start=1):
        args = {
            "url": f"https://visionias.in/current-affairs/monthly/{name}#batch-{n}",
            "title": f"Vision IAS monthly current affairs ({name})",
            "text": batch,
            "sourceId": "vision_monthly",
            "publishedOn": month_start,
        }
        subprocess.run(
            ["npx", "convex", "run", "--prod", "library/intake:ingestDocument", json.dumps(args)],
            cwd=ROOT / "web",
            check=True,
        )


if __name__ == "__main__":
    main()
