"""M7 offline LingBot-Map reconstruction attached to a submission.

Run this with the live AccessAI server stopped:

    python server/tools/reconstruct.py <recording-folder> --submission <uuid>

LingBot-Map runs in its own virtual environment.  Set ``LINGBOT_PYTHON`` to the
venv's Python, ``LINGBOT_MODEL`` to its checkpoint and (optionally)
``LINGBOT_HOME`` to the repository root in ``server/.env``.  The same file is
also the worker executed by that interpreter (``--worker``), so PyTorch and
LingBot-Map are never imported into the server environment.

The tool selects a few evenly spaced frames, runs low-memory streaming
inference (``--offload_to_cpu --num_scale_frames 2``), writes a downsampled
binary PLY compatible with the review preview, and attaches it to the chosen
submission.  On GPU or host out-of-memory it reports the failure and exits
without changing the submission.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Sequence

SERVER_DIR = Path(__file__).resolve().parent.parent
ROOT_DIR = SERVER_DIR.parent
CONFIG_PATH = ROOT_DIR / "config" / "app.config.json"
if str(SERVER_DIR) not in sys.path:
    sys.path.insert(0, str(SERVER_DIR))
SERVER_PORT = 8000
IMAGE_EXTS = (".jpg", ".jpeg", ".png")
OOM_EXIT = 42
PLY_VERTEX = re.compile(rb"element\s+vertex\s+(\d+)", re.IGNORECASE)


# ---------------------------------------------------------------------------
# Shared helpers
# ---------------------------------------------------------------------------


def load_config() -> dict[str, Any]:
    with CONFIG_PATH.open("r", encoding="utf-8") as handle:
        config = json.load(handle)
    section = config.get("reconstruct")
    if not isinstance(section, dict):
        raise SystemExit(
            "config/app.config.json has no 'reconstruct' section; add the M7 "
            "tunables before running this tool."
        )
    return section


def load_env() -> None:
    try:
        from dotenv import load_dotenv
    except ImportError:
        return
    load_dotenv(SERVER_DIR / ".env")


def image_paths(folder: Path) -> list[Path]:
    paths = [
        path
        for path in folder.iterdir()
        if path.is_file() and path.suffix.lower() in IMAGE_EXTS
    ]
    return sorted(paths, key=lambda path: path.name)


def select_paths(paths: Sequence[Path], max_frames: int) -> list[Path]:
    """Pick evenly spaced frames so one long recording stays within memory."""
    items = list(paths)
    if max_frames <= 0 or len(items) <= max_frames:
        return items
    if max_frames == 1:
        return items[:1]
    step = (len(items) - 1) / (max_frames - 1)
    picked: list[Path] = []
    for index in range(max_frames):
        path = items[round(index * step)]
        if not picked or path != picked[-1]:
            picked.append(path)
    return picked


def server_is_running(port: int = SERVER_PORT) -> bool:
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=0.4):
            return True
    except OSError:
        return False


def resolve_recording(value: str) -> Path:
    candidate = Path(value).expanduser()
    if candidate.is_dir():
        return candidate.resolve()
    fallback = SERVER_DIR / "recordings" / value
    if fallback.is_dir():
        return fallback.resolve()

    root = SERVER_DIR / "recordings"
    available = (
        sorted(path.name for path in root.iterdir() if path.is_dir())
        if root.is_dir()
        else []
    )
    hint = ", ".join(available[:20]) if available else "(none)"
    raise SystemExit(
        f"recording folder not found: {value}\n"
        f"looked in {candidate} and {fallback}\n"
        f"available under server/recordings: {hint}"
    )


def ply_vertex_count(path: Path) -> int:
    if not path.is_file():
        return 0
    with path.open("rb") as handle:
        head = handle.read(8192)
    match = PLY_VERTEX.search(head)
    return int(match.group(1)) if match else 0


def write_ply(path: Path, xyz: Any, rgb: Any) -> None:
    """Write x/y/z float32 + red/green/blue uint8, the format the preview reads."""
    import numpy as np

    count = int(len(xyz))
    vertices = np.empty(
        count,
        dtype=[
            ("x", "<f4"),
            ("y", "<f4"),
            ("z", "<f4"),
            ("red", "u1"),
            ("green", "u1"),
            ("blue", "u1"),
        ],
    )
    vertices["x"] = xyz[:, 0]
    vertices["y"] = xyz[:, 1]
    vertices["z"] = xyz[:, 2]
    vertices["red"] = rgb[:, 0]
    vertices["green"] = rgb[:, 1]
    vertices["blue"] = rgb[:, 2]

    header = (
        "ply\n"
        "format binary_little_endian 1.0\n"
        f"element vertex {count}\n"
        "property float x\n"
        "property float y\n"
        "property float z\n"
        "property uchar red\n"
        "property uchar green\n"
        "property uchar blue\n"
        "end_header\n"
    ).encode("ascii")

    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("wb") as handle:
        handle.write(header)
        handle.write(vertices.tobytes())


# ---------------------------------------------------------------------------
# LingBot-Map worker (runs inside the LingBot virtual environment)
# ---------------------------------------------------------------------------


def worker_main(args: argparse.Namespace) -> int:
    try:
        import numpy as np
        import torch
    except ImportError as exc:
        print(
            f"ERROR: {exc}. Run this worker with the Python from LingBot-Map's "
            "own virtual environment (LINGBOT_PYTHON).",
            file=sys.stderr,
        )
        return 1

    if not torch.cuda.is_available():
        print(
            "ERROR: CUDA is not available to LingBot-Map. M7 reconstruction "
            "needs the 6 GB NVIDIA GPU.",
            file=sys.stderr,
        )
        return 1

    try:
        from lingbot_map.models.gct_stream import GCTStream
        from lingbot_map.utils.load_fn import load_and_preprocess_images
    except ImportError as exc:
        print(
            f"ERROR: could not import LingBot-Map ({exc}). Install it in its "
            "own virtual environment and set LINGBOT_HOME / LINGBOT_PYTHON.",
            file=sys.stderr,
        )
        return 1

    folder = Path(args.image_folder)
    paths = select_paths(image_paths(folder), args.max_frames)
    if len(paths) <= args.num_scale_frames:
        print(
            f"ERROR: {len(paths)} frame(s) found but more than "
            f"{args.num_scale_frames} are needed for scale + streaming.",
            file=sys.stderr,
        )
        return 1

    out_path = Path(args.out)
    device = torch.device("cuda")
    print(
        f"LingBot-Map: {len(paths)} frame(s) at {args.image_size}px, "
        f"scale_frames={args.num_scale_frames}, "
        f"offload_to_cpu={args.offload_to_cpu}"
    )
    print(f"GPU: {torch.cuda.get_device_name(0)}")

    try:
        print(f"Loading checkpoint: {args.model_path}")
        model = GCTStream(
            img_size=args.image_size,
            patch_size=14,
            enable_3d_rope=True,
            max_frame_num=1024,
            kv_cache_sliding_window=64,
            kv_cache_scale_frames=args.num_scale_frames,
            kv_cache_cross_frame_special=True,
            kv_cache_include_scale_frames=True,
            use_sdpa=args.use_sdpa,
            camera_num_iterations=args.camera_num_iterations,
        )
        checkpoint = torch.load(
            args.model_path, map_location="cpu", weights_only=False
        )
        state = checkpoint.get("model", checkpoint)
        missing, unexpected = model.load_state_dict(state, strict=False)
        print(
            f"Checkpoint loaded (missing={len(missing)}, "
            f"unexpected={len(unexpected)})"
        )
        model = model.to(device).eval()

        dtype = (
            torch.bfloat16
            if torch.cuda.get_device_capability()[0] >= 8
            else torch.float16
        )
        if getattr(model, "aggregator", None) is not None:
            model.aggregator = model.aggregator.to(dtype=dtype)

        print("Loading frames...")
        images = load_and_preprocess_images(
            [str(path) for path in paths],
            mode="crop",
            image_size=args.image_size,
            patch_size=14,
        ).to(device)
        torch.cuda.empty_cache()

        output_device = torch.device("cpu") if args.offload_to_cpu else None
        print("Running streaming inference...")
        started = time.time()
        with torch.no_grad(), torch.amp.autocast("cuda", dtype=dtype):
            predictions = model.inference_streaming(
                images,
                num_scale_frames=args.num_scale_frames,
                keyframe_interval=args.keyframe_interval,
                output_device=output_device,
            )
        print(f"Inference finished in {time.time() - started:.1f}s")

        world = predictions.get("world_points")
        confidence = predictions.get("world_points_conf")
        colours = predictions.get("images")
        if colours is None:
            colours = images
        if world is None or confidence is None:
            print(
                "ERROR: LingBot-Map did not return world_points / "
                "world_points_conf.",
                file=sys.stderr,
            )
            return 1

        # inference_streaming may keep a leading batch dimension.
        if world.ndim == 5 and world.shape[0] == 1:
            world = world[0]
        if confidence.ndim == 4 and confidence.shape[0] == 1:
            confidence = confidence[0]
        if colours.ndim == 5 and colours.shape[0] == 1:
            colours = colours[0]

        world = world.detach().float().cpu().numpy()
        confidence = confidence.detach().float().cpu().numpy()
        colours = colours.detach().float().cpu().numpy()

        if colours.ndim != 4 or colours.shape[1] != 3:
            print(
                f"ERROR: unexpected colour shape {colours.shape}.",
                file=sys.stderr,
            )
            return 1
        colours = colours.transpose(0, 2, 3, 1)
        if world.shape[:3] != confidence.shape or world.shape[:3] != colours.shape[:3]:
            print(
                "ERROR: point/confidence/image shapes disagree: "
                f"{world.shape[:3]} vs {confidence.shape} vs {colours.shape[:3]}",
                file=sys.stderr,
            )
            return 1

        xyz = world.reshape(-1, 3)
        scores = confidence.reshape(-1)
        rgb = (colours.reshape(-1, 3) * 255.0).clip(0, 255).astype(np.uint8)

        finite = np.isfinite(xyz).all(axis=1) & np.isfinite(scores)
        if not finite.any():
            print("ERROR: reconstruction produced no finite points.", file=sys.stderr)
            return 1

        threshold = (
            float(np.percentile(scores[finite], args.conf_percentile))
            if args.conf_percentile > 0
            else float("-inf")
        )
        indices = np.flatnonzero(finite & (scores >= threshold))
        if indices.size == 0:
            print("ERROR: no points survived the confidence filter.", file=sys.stderr)
            return 1
        if indices.size > args.max_points:
            best = np.argsort(scores[indices], kind="stable")[-args.max_points :]
            indices = indices[best]

        del predictions, world, confidence, colours
        write_ply(out_path, xyz[indices], rgb[indices])
        print(
            f"Wrote {indices.size} points to {out_path} "
            f"({out_path.stat().st_size / 1024.0 / 1024.0:.1f} MB)"
        )
        if torch.cuda.is_available():
            print(
                "GPU peak during inference: "
                f"{torch.cuda.max_memory_allocated() / 1e9:.2f} GB"
            )
        return 0

    except torch.cuda.OutOfMemoryError:
        print(
            "OUT OF MEMORY: LingBot-Map ran out of GPU memory. "
            "No submission was changed. Lower reconstruct.max_frames or "
            "reconstruct.image_size, or free the GPU, then retry.",
            file=sys.stderr,
        )
        return OOM_EXIT
    except (MemoryError, RuntimeError) as exc:
        message = str(exc)
        if isinstance(exc, MemoryError) or "out of memory" in message.lower():
            print(
                "OUT OF MEMORY: LingBot-Map ran out of memory. "
                "No submission was changed. Lower reconstruct.max_frames or "
                "reconstruct.image_size, or free the GPU, then retry.",
                file=sys.stderr,
            )
            return OOM_EXIT
        print(f"ERROR: reconstruction failed: {message}", file=sys.stderr)
        return 1


# ---------------------------------------------------------------------------
# Orchestrator (runs in the server virtual environment)
# ---------------------------------------------------------------------------


async def load_submission(submission_id: str) -> dict[str, Any] | None:
    from app.db import Database
    from app.settings import get_settings

    settings = get_settings()
    database = Database(settings.supabase_url, settings.supabase_secret_key)
    return await database.get_submission(submission_id)


async def attach_to_submission(
    submission_id: str,
    ply_path: Path,
    point_count: int,
    frame_count: int,
    recording: str,
    args: argparse.Namespace,
) -> str:
    from app.db import Database
    from app.settings import get_settings

    settings = get_settings()
    database = Database(settings.supabase_url, settings.supabase_secret_key)

    row = await database.get_submission(submission_id)
    if row is None:
        raise SystemExit(f"submission not found: {submission_id}")

    payload = row.get("payload")
    payload = dict(payload) if isinstance(payload, dict) else {}
    user_id = str(row.get("user_id") or "reconstruction")
    stamp = int(time.time())
    storage_path = f"{user_id}/recon_{stamp}_{uuid.uuid4().hex[:8]}.ply"

    await database.upload_map(storage_path, ply_path.read_bytes())

    previous = payload.get("ply_path")
    reconstruction = {
        "tool": "lingbot-map",
        "created_at": datetime.now(timezone.utc).isoformat(),
        "recording": recording,
        "frames": frame_count,
        "image_size": args.image_size,
        "num_scale_frames": args.num_scale_frames,
        "conf_percentile": args.conf_percentile,
        "max_points": args.max_points,
    }
    if previous and previous != storage_path:
        reconstruction["previous_ply_path"] = str(previous)

    updated = {
        **payload,
        "ply_path": storage_path,
        "points": point_count,
        "reconstruction": reconstruction,
    }
    await database.update_submission(submission_id, {"payload": updated})
    return storage_path


def positive_int(value: str) -> int:
    number = int(value)
    if number <= 0:
        raise argparse.ArgumentTypeError("must be greater than zero")
    return number


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description=(
            "Run LingBot-Map on a folder under server/recordings and attach the "
            "downsampled PLY to one submission. Stop the live server first."
        )
    )
    parser.add_argument(
        "recording",
        nargs="?",
        help="folder under server/recordings, or an absolute folder of frames",
    )
    parser.add_argument(
        "--submission",
        help="submission UUID to attach the reconstructed PLY to",
    )
    parser.add_argument("--out", help="write the PLY here instead of recordings/reconstructed")
    parser.add_argument("--max-frames", type=positive_int, help="frames sent to LingBot-Map")
    parser.add_argument("--image-size", type=positive_int, help="square model input size")
    parser.add_argument(
        "--num-scale-frames",
        "--num_scale_frames",
        dest="num_scale_frames",
        type=positive_int,
        help="low-memory scale frames",
    )
    parser.add_argument("--camera-iterations", type=positive_int, help="camera refinement steps")
    parser.add_argument("--keyframe-interval", type=positive_int, help="KV cache keyframe interval")
    parser.add_argument("--conf-percentile", type=float, help="drop points below this confidence percentile")
    parser.add_argument("--max-points", type=positive_int, help="cap on exported PLY vertices")
    parser.add_argument("--timeout", type=positive_int, help="worker timeout in seconds")
    parser.add_argument("--use-sdpa", action="store_true", help="use SDPA instead of FlashInfer")
    parser.add_argument("--python", help="LingBot virtualenv Python (default: LINGBOT_PYTHON)")
    parser.add_argument("--model", help="LingBot checkpoint (default: LINGBOT_MODEL)")
    parser.add_argument("--lingbot-home", help="LingBot-Map repo root (default: LINGBOT_HOME)")

    # Internal worker flags. They are hidden from the public help because the
    # orchestrator supplies them when re-running this file in LingBot's venv.
    parser.add_argument("--worker", action="store_true", help=argparse.SUPPRESS)
    parser.add_argument("--image-folder", help=argparse.SUPPRESS)
    parser.add_argument("--model-path", help=argparse.SUPPRESS)
    parser.add_argument(
        "--offload-to-cpu",
        "--offload_to_cpu",
        dest="offload_to_cpu",
        action=argparse.BooleanOptionalAction,
        default=True,
        help=argparse.SUPPRESS,
    )
    return parser


def main() -> int:
    args = build_parser().parse_args()
    if args.worker:
        return worker_main(args)

    if not args.recording:
        raise SystemExit("provide a recording folder under server/recordings")
    if server_is_running():
        raise SystemExit(
            f"the AccessAI server is listening on port {SERVER_PORT}. Stop it "
            "before running M7 reconstruction, then try again."
        )

    config = load_config()
    load_env()

    max_frames = args.max_frames or int(config["max_frames"])
    image_size = args.image_size or int(config["image_size"])
    num_scale_frames = args.num_scale_frames or int(config["num_scale_frames"])
    camera_iterations = args.camera_iterations or int(config["camera_num_iterations"])
    keyframe_interval = args.keyframe_interval or int(config["keyframe_interval"])
    conf_percentile = (
        args.conf_percentile
        if args.conf_percentile is not None
        else float(config["conf_percentile"])
    )
    max_points = args.max_points or int(config["max_points"])
    timeout = args.timeout or int(config["timeout_s"])
    use_sdpa = bool(args.use_sdpa or config.get("use_sdpa", False))

    if image_size % 14 != 0:
        raise SystemExit("--image-size must be a multiple of the 14 px patch size")
    if not 0 <= conf_percentile < 100:
        raise SystemExit("--conf-percentile must be between 0 and 99")
    if max_frames <= num_scale_frames:
        raise SystemExit(
            "--max-frames must be greater than --num-scale-frames so there is "
            "at least one streaming frame"
        )

    folder = resolve_recording(args.recording)
    paths = image_paths(folder)
    if not paths:
        raise SystemExit(f"no .jpg/.jpeg/.png frames found in {folder}")
    selected = select_paths(paths, max_frames)
    if len(selected) <= num_scale_frames:
        raise SystemExit(
            f"only {len(selected)} frame(s) selected; more than "
            f"{num_scale_frames} are needed"
        )

    python = args.python or os.getenv("LINGBOT_PYTHON", "")
    model = args.model or os.getenv("LINGBOT_MODEL", "")
    home = args.lingbot_home or os.getenv("LINGBOT_HOME", "")
    if not python:
        raise SystemExit(
            "set LINGBOT_PYTHON in server/.env or pass --python (the LingBot "
            "virtualenv's python.exe)"
        )
    python_path = Path(python).expanduser()
    if not python_path.is_file():
        resolved = shutil.which(python)
        if resolved:
            python_path = Path(resolved)
    if not python_path.is_file():
        raise SystemExit(f"LINGBOT_PYTHON does not exist: {python}")
    python_path = python_path.resolve()
    if not model:
        raise SystemExit("set LINGBOT_MODEL in server/.env or pass --model")
    model_path = Path(model).expanduser()
    if not model_path.is_file():
        raise SystemExit(f"LINGBOT_MODEL does not exist: {model_path}")
    model_path = model_path.resolve()
    home_path = Path(home).expanduser() if home else None
    if home_path is not None and not home_path.is_dir():
        raise SystemExit(f"LINGBOT_HOME does not exist: {home_path}")
    if home_path is not None:
        home_path = home_path.resolve()

    if args.out:
        out_path = Path(args.out).expanduser().resolve()
    else:
        stamp = time.strftime("%Y%m%d_%H%M%S")
        out_path = (
            SERVER_DIR
            / "recordings"
            / "reconstructed"
            / f"{folder.name}_{stamp}.ply"
        )
    if out_path.exists():
        out_path = out_path.with_name(
            f"{out_path.stem}_{uuid.uuid4().hex[:6]}{out_path.suffix}"
        )
    out_path.parent.mkdir(parents=True, exist_ok=True)

    # Check the target submission before spending GPU time on inference.
    if args.submission:
        try:
            row = asyncio.run(load_submission(args.submission))
        except Exception as exc:
            raise SystemExit(
                f"could not check submission {args.submission}: {exc}"
            ) from exc
        if row is None:
            raise SystemExit(f"submission not found: {args.submission}")

    command = [
        str(python_path),
        str(Path(__file__).resolve()),
        "--worker",
        "--image-folder",
        str(folder),
        "--model-path",
        str(model_path),
        "--out",
        str(out_path),
        "--image-size",
        str(image_size),
        "--num_scale_frames",
        str(num_scale_frames),
        "--camera-iterations",
        str(camera_iterations),
        "--keyframe-interval",
        str(keyframe_interval),
        "--max-frames",
        str(max_frames),
        "--conf-percentile",
        str(conf_percentile),
        "--max-points",
        str(max_points),
        "--offload_to_cpu",
    ]
    if use_sdpa:
        command.append("--use-sdpa")

    environment = os.environ.copy()
    environment.setdefault(
        "PYTORCH_CUDA_ALLOC_CONF", "expandable_segments:True"
    )
    if home_path is not None:
        existing = environment.get("PYTHONPATH")
        environment["PYTHONPATH"] = (
            f"{home_path}{os.pathsep}{existing}" if existing else str(home_path)
        )

    print(f"Recording:  {folder}")
    print(f"Frames:     {len(selected)} of {len(paths)} (max {max_frames})")
    print(f"Worker:     {python_path}")
    print(f"Model:      {model_path}")
    print(f"LingBot:    {home_path or '(installed package)'}")
    print(f"Output:     {out_path}")
    print(f"Submission: {args.submission or '(local export only)'}")
    print()

    try:
        result = subprocess.run(
            command,
            cwd=str(home_path) if home_path is not None else None,
            env=environment,
            timeout=timeout,
            check=False,
        )
    except subprocess.TimeoutExpired:
        print(
            f"ERROR: reconstruction exceeded {timeout}s. No submission was "
            "changed. Lower reconstruct.max_frames or raise reconstruct.timeout_s.",
            file=sys.stderr,
        )
        return 1

    if result.returncode == OOM_EXIT:
        try:
            out_path.unlink()
        except OSError:
            pass
        print(
            "Reconstruction ran out of memory. No submission was changed. Try "
            "a lower reconstruct.max_frames (for example 8), a smaller "
            "reconstruct.image_size (for example 392), or free the GPU.",
            file=sys.stderr,
        )
        return 2
    if result.returncode != 0:
        print(
            f"ERROR: LingBot-Map worker exited with code {result.returncode}. "
            "No submission was changed.",
            file=sys.stderr,
        )
        return 1

    point_count = ply_vertex_count(out_path)
    if point_count <= 0:
        print(
            f"ERROR: worker did not write a valid PLY at {out_path}. "
            "No submission was changed.",
            file=sys.stderr,
        )
        return 1

    print(f"\nReconstructed PLY: {out_path} ({point_count} points)")
    if not args.submission:
        print("No --submission given, so the PLY was not attached.")
        return 0

    try:
        storage_path = asyncio.run(
            attach_to_submission(
                args.submission,
                out_path,
                point_count,
                len(selected),
                folder.name,
                argparse.Namespace(
                    image_size=image_size,
                    num_scale_frames=num_scale_frames,
                    conf_percentile=conf_percentile,
                    max_points=max_points,
                ),
            )
        )
    except SystemExit:
        raise
    except Exception as exc:
        print(
            f"ERROR: could not attach the PLY to submission "
            f"{args.submission}: {exc}",
            file=sys.stderr,
        )
        return 1

    print(f"Attached to submission {args.submission} as maps/{storage_path}")
    print("Open /admin/review to preview the reconstructed point cloud.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
