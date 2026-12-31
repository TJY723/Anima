"""Check public static roots before copying them into distributable packages."""

from collections.abc import Iterable

VIEWER = {"anima-stage/" + filename for filename in (
    "index.html", "motion.js", "renderer.js", "stage.js", "viewer.css",
)}
MODEL = (".moc", ".moc3", ".model3.json", ".physics3.json", ".motion3.json", ".pose3.json",
         ".exp3.json", ".userdata3.json", ".cdi3.json", ".can3", ".cmo3")


def check_public(files: Iterable[str]) -> None:
    present = set()
    for name in files:
        if name == "anima-stage/.gitignore":
            continue
        path = name.replace("\\", "/").casefold()
        if (path.startswith("anima-stage/") and name not in VIEWER
                or "vendor" in path.split("/") or "live2dcubismcore" in path or path.endswith(MODEL)):
            raise ValueError("Unexpected asset in public WebUI. Build from a clean tree without local runtimes or models.")
        present.add(name)
    if not VIEWER.issubset(present):
        raise ValueError("The public viewer is incomplete. Check the WebUI build and its file list.")
