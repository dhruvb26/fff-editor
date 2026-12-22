#!/usr/bin/env python3
"""List and fill the form fields of a PDF (AcroForm) with pypdf."""

from __future__ import annotations

import argparse
import json
import logging
import sys
from pathlib import Path
from typing import Any

from pypdf import PdfReader, PdfWriter
from pypdf.generic import NameObject

READ_ONLY = 1 << 0
PUSHBUTTON = 1 << 16
EDITABLE_CHOICE = 1 << 18


def open_pdf(path: Path) -> PdfReader:
    reader = PdfReader(path)
    if reader.is_encrypted and not reader.decrypt(""):
        sys.exit(f"error: {path} needs a password to open")
    return reader


def lineage(widget: Any) -> list[Any]:
    nodes = [widget]
    while "/Parent" in nodes[-1]:
        nodes.append(nodes[-1]["/Parent"].get_object())
    return nodes


def inherited(nodes: list[Any], key: str) -> Any:
    return next((node[key] for node in nodes if key in node), None)


def on_states(widget: Any) -> list[str]:
    normal = widget.get("/AP", {}).get("/N", {})
    return [state[1:] for state in normal if state != "/Off"]


def choices(nodes: list[Any]) -> list[str]:
    options = inherited(nodes, "/Opt") or []
    return [str(option[0] if isinstance(option, list) else option) for option in options]


def position(page: Any, widget: Any) -> dict[str, float]:
    """Return where a field is, as fractions of the page from its top left."""
    box = page.cropbox
    x1, y1, x2, y2 = (float(value) for value in widget["/Rect"])
    width, height = float(box.width), float(box.height)
    return {
        "left": (min(x1, x2) - float(box.left)) / width,
        "top": (float(box.top) - max(y1, y2)) / height,
        "width": abs(x2 - x1) / width,
        "height": abs(y2 - y1) / height,
    }


def collect_fields(reader: PdfReader) -> dict[str, dict[str, Any]]:
    fields: dict[str, dict[str, Any]] = {}
    for page_number, page in enumerate(reader.pages, start=1):
        for annotation in page.get("/Annots") or []:
            widget = annotation.get_object()
            if widget.get("/Subtype") != "/Widget":
                continue
            nodes = lineage(widget)
            name = ".".join(str(node["/T"]) for node in reversed(nodes) if "/T" in node)
            flags = int(inherited(nodes, "/Ff") or 0)
            kind = {"/Tx": "text", "/Btn": "button", "/Ch": "choice", "/Sig": "signature"}.get(
                inherited(nodes, "/FT"), "unknown"
            )
            if kind == "button" and flags & PUSHBUTTON:
                continue

            value = inherited(nodes, "/V")
            value = "" if value is None else str(value)
            if kind == "button":
                value = value.removeprefix("/")
                value = "" if value == "Off" else value

            field = fields.setdefault(
                name,
                {
                    "name": name,
                    "page": page_number,
                    "type": kind,
                    "label": " ".join(str(inherited(nodes, "/TU") or "").split()),
                    "value": value,
                    "position": position(page, widget),
                },
            )
            if flags & READ_ONLY:
                field["read_only"] = True
            if kind == "text" and inherited(nodes, "/MaxLen") is not None:
                field["max_length"] = int(inherited(nodes, "/MaxLen"))
            if kind == "choice":
                field["options"] = choices(nodes)
                if flags & EDITABLE_CHOICE:
                    field["custom_value_allowed"] = True
            if kind == "button":
                states = field.setdefault("options", [])
                states.extend(state for state in on_states(widget) if state not in states)
    return fields


def list_command(args: argparse.Namespace) -> None:
    for field in collect_fields(open_pdf(args.pdf)).values():
        print(json.dumps(field, ensure_ascii=False))


def fill_command(args: argparse.Namespace) -> None:
    if args.output.resolve() == args.pdf.resolve():
        sys.exit("error: write to a new file instead of overwriting the original")
    reader = open_pdf(args.pdf)
    fields = collect_fields(reader)
    if not fields:
        sys.exit("error: this PDF has no fillable fields")
    if any(field["type"] == "signature" and field["value"] for field in fields.values()):
        sys.exit("error: this PDF is digitally signed, and editing it would break the signature")

    # The values were already checked against the fields' options and limits.
    requested: dict[str, str] = json.load(sys.stdin)
    values = {
        name: f"/{value}" if fields[name]["type"] == "button" else value
        for name, value in requested.items()
    }

    writer = PdfWriter(clone_from=reader)
    form = writer.root_object["/AcroForm"]
    # Viewers that support XFA would show its separate, unfilled copy of the form.
    form.pop(NameObject("/XFA"), None)
    # Usage rights are signed over the original bytes, so they are invalid after an edit.
    writer.root_object.pop(NameObject("/Perms"), None)
    if values:
        writer.update_page_form_field_values(None, values, auto_regenerate=False)
    args.output.parent.mkdir(parents=True, exist_ok=True)
    writer.write(args.output)

    saved = collect_fields(PdfReader(args.output))
    wrong = []
    for name, expected in requested.items():
        if saved[name]["value"] != expected:
            wrong.append(f"{name}: expected {expected!r}, found {saved[name]['value']!r}")
    if wrong:
        sys.exit("error: some values were not saved correctly\n" + "\n".join(wrong))
    print(f"Filled and verified {len(values)} fields in {args.output}")


def main() -> None:
    logging.getLogger("pypdf").setLevel(logging.ERROR)
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(required=True)

    list_parser = commands.add_parser("list", help="print one JSON object per field")
    list_parser.add_argument("pdf", type=Path)
    list_parser.set_defaults(run=list_command)

    fill_parser = commands.add_parser("fill", help="fill fields from a JSON object of names and values on stdin")
    fill_parser.add_argument("pdf", type=Path)
    fill_parser.add_argument("output", type=Path)
    fill_parser.set_defaults(run=fill_command)

    args = parser.parse_args()
    args.run(args)


if __name__ == "__main__":
    main()
