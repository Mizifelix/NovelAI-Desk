"""Model catalog and read-only argv helpers. No CLI, filesystem or network I/O."""

from __future__ import annotations

import json
import os
import re
from dataclasses import dataclass
from typing import Sequence


@dataclass(frozen=True)
class Model:
    """One visible CLI model, with declared options in catalog order."""

    slug: str
    name: str
    input_modalities: tuple[str, ...]
    efforts: tuple[str, ...]
    speeds: tuple[str, ...]
    default_effort: str | None


def _declared(items: list, key: str) -> tuple[str, ...]:
    """Accept either the catalog's objects or shorthand strings."""
    if not isinstance(items, list):
        raise ValueError(f"Expected a list of {key} values")
    result = []
    for item in items:
        value = item.get(key) if isinstance(item, dict) else item
        if not isinstance(value, str) or not re.fullmatch(r"[a-z0-9][a-z0-9_.-]*", value):
            raise ValueError(f"Invalid {key} in model catalog")
        result.append(value)
    return tuple(dict.fromkeys(result))


def parse_catalog(
    catalog: str | bytes | dict, *, require_image: bool = False
) -> dict[str, Model]:
    """Index a Codex model catalog by slug, optionally keeping image inputs only.

    Supply the decoded object or JSON output of a supported CLI's
    'debug models --bundled' command. Only visibility='list' rows are offered.
    The priority service tier is exposed as fast, matching the CLI setting.
    A catalog entry is not a guarantee of access on a particular account.
    """
    if isinstance(catalog, (str, bytes)):
        catalog = json.loads(catalog)
    if not isinstance(catalog, dict) or not isinstance(catalog.get("models"), list):
        raise ValueError("Expected an object with a models array")

    models = {}
    for row in catalog["models"]:
        if not isinstance(row, dict) or not isinstance(row.get("visibility"), str):
            raise ValueError("Expected a model object with visibility")
        if row["visibility"] != "list":
            continue
        modalities = _declared(row.get("input_modalities"), "modality")
        if require_image and "image" not in modalities:
            continue
        slug = row.get("slug")
        if not isinstance(slug, str) or not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9._:-]{0,199}", slug):
            raise ValueError("Invalid model slug")
        if slug in models:
            raise ValueError(f"Duplicate model slug: {slug}")
        name = row.get("display_name")
        if not isinstance(name, str) or not name.strip():
            raise ValueError(f"Missing display name for {slug}")
        efforts = _declared(row.get("supported_reasoning_levels", []), "effort")
        default = row.get("default_reasoning_level")
        if default is not None and default not in efforts:
            raise ValueError(f"Undeclared default reasoning level for {slug}")
        tiers = _declared(row.get("service_tiers", []), "id")
        tiers += _declared(row.get("additional_speed_tiers", []), "id")
        speeds = tuple(dict.fromkeys("fast" if tier == "priority" else tier for tier in tiers))
        models[slug] = Model(slug, name, modalities, efforts, speeds, default)
    return models


def build_exec_args(
    model: Model,
    *,
    effort: str | None = None,
    speed: str | None = None,
    images: Sequence[str | os.PathLike[str]] = (),
) -> list[str]:
    """Build, but never run, a read-only Codex exec command for a catalog model.

    Pass a model from parse_catalog. Omit effort/speed for CLI defaults.
    If executing elsewhere, use an argument array (not a shell command)
    and send the prompt on standard input. Read-only does not prevent the
    CLI from reading files; use a clean working directory and trusted inputs.
    """
    args = [
        "codex", "--ask-for-approval", "never", "exec", "--ephemeral",
        "--ignore-user-config", "--sandbox", "read-only", "--model", model.slug,
        "-c", 'web_search="disabled"', "-c", "mcp_servers={}",
        "--disable", "shell_tool", "--disable", "unified_exec",
    ]
    for value, options, key in (
        (effort, model.efforts, "model_reasoning_effort"),
        (speed, model.speeds, "service_tier"),
    ):
        if value is not None:
            if value not in options:
                raise ValueError(f"Unsupported {key} for {model.slug}: {value!r}")
            args.extend(["-c", key + "=" + json.dumps(value)])
    if isinstance(images, (str, bytes)):
        raise ValueError("Pass a sequence of image paths, not a single string")
    if images and "image" not in model.input_modalities:
        raise ValueError(f"{model.slug} does not support image inputs")
    for image in images:
        path = os.fspath(image)
        # The CLI treats a comma as an image list delimiter.
        if not isinstance(path, str) or not path or "," in path or "\x00" in path:
            raise ValueError("Expected a nonempty image path without commas or NULs")
        args.append("--image=" + path)
    args.append("-")
    return args
