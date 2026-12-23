#!/usr/bin/env python3
"""Draw a report.json from score.ts as one picture, report.png, next to it.

    .venv/bin/python3 evals/graph.py [output folder]

It shows each model's precision, recall and F1, what happened to its fields, its F1 against what it
cost if usage.ts was run, and its F1 on every form. Without a folder, it draws workspace/outputs.
"""

from __future__ import annotations

import json
import logging
import sys
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.colors import LinearSegmentedColormap

# The design system's colours: ink on a pale wash, white cards, and one blue for every score.
INK = "#191919"
MUTED = "#6B6B6B"
WASH = "#F8F8F8"
CARD = "#FFFFFF"
BORDER = "#E3E3E3"
BLUE = "#317CFF"
OUTCOMES = {"correct": "#00A558", "wrong": "#C81E1E", "missing": "#D1D1D1", "extra": "#F59E0B"}
# The fill stops short of full blue, so that the numbers stay readable on it.
SCORE_COLORS = LinearSegmentedColormap.from_list("score", [CARD, "#7FACFF"])

SCORES = [("precision", "Precision"), ("recall", "Recall"), ("f1", "F1")]


def percent(value: float | None) -> str:
    return "n/a" if value is None else f"{100 * value:.0f}%"


def short(model: str) -> str:
    return model.split("/")[-1]


def matrix(axis, values: list[list[float | None]], notes: list[list[str]], rows: list[str], columns: list[str]):
    """A table whose cells are shaded by their value, each with the value written in it."""
    shades = [[0 if value is None else value for value in row] for row in values]
    axis.imshow(shades, cmap=SCORE_COLORS, vmin=0, vmax=1, aspect="auto")
    axis.set_xticks(range(len(columns)), columns)
    axis.set_yticks(range(len(rows)), rows)
    axis.xaxis.tick_top()
    axis.tick_params(length=0, colors=INK, labelsize=9)
    # White lines between the cells.
    axis.set_xticks([x - 0.5 for x in range(1, len(columns))], minor=True)
    axis.set_yticks([y - 0.5 for y in range(1, len(rows))], minor=True)
    axis.grid(which="minor", color=CARD, linewidth=2)
    axis.tick_params(which="minor", length=0)
    for y, row in enumerate(values):
        for x, value in enumerate(row):
            note = notes[y][x]
            axis.text(x, y - (0.14 if note else 0), percent(value), ha="center", va="center", color=INK, fontsize=10, fontweight="medium")
            if note:
                axis.text(x, y + 0.22, note, ha="center", va="center", color=MUTED, fontsize=7.5)


def outcomes(axis, models: list[dict]):
    """One bar per model, split into what happened to its fields. The bars share a scale."""
    names = [short(model["model"]) for model in models]
    left = [0] * len(models)
    for key, color in OUTCOMES.items():
        counts = [model[key] for model in models]
        axis.barh(names, counts, left=left, color=color, edgecolor=CARD, linewidth=1.5, height=0.55, label=key.capitalize())
        for y, (start, count) in enumerate(zip(left, counts)):
            if count >= 14:
                axis.text(start + count / 2, y, str(count), ha="center", va="center", fontsize=8.5, color=CARD if key != "missing" else INK)
        left = [start + count for start, count in zip(left, counts)]
    axis.invert_yaxis()
    axis.set_xlabel("Fields", color=MUTED, fontsize=9)
    axis.tick_params(length=0, colors=INK, labelsize=9)
    axis.xaxis.grid(True, color=BORDER, linewidth=0.8)
    axis.set_axisbelow(True)
    axis.legend(loc="upper center", bbox_to_anchor=(0.62, 1.17), ncols=4, frameon=False, fontsize=8.5, handlelength=1, handleheight=1)


def cost_and_time(axis, models: list[dict]):
    """F1 against cost, one point per model, with how long its longest turn took."""
    for model in models:
        usage = model.get("usage")
        if not usage or model["f1"] is None:
            continue
        axis.scatter(usage["cost"], 100 * model["f1"], s=70, color=BLUE, edgecolor=CARD, linewidth=1.5, zorder=3)
        minutes, seconds = divmod(round(usage["longestSeconds"]), 60)
        axis.annotate(
            f"{short(model['model'])}\n${usage['cost']:.2f} · {minutes}m {seconds:02d}s",
            (usage["cost"], 100 * model["f1"]),
            xytext=(8, -4), textcoords="offset points", fontsize=8, color=INK, va="top",
        )
    axis.set_xlabel("Cost of the 11 forms, in dollars, with the longest turn's time", color=MUTED, fontsize=9)
    axis.set_ylabel("F1, %", color=MUTED, fontsize=9)
    axis.set_xlim(left=0)
    axis.margins(x=0.25, y=0.25)
    axis.tick_params(length=0, colors=INK, labelsize=9)
    axis.grid(True, color=BORDER, linewidth=0.8)
    axis.set_axisbelow(True)


def card(axis, title: str):
    axis.set_facecolor(CARD)
    for spine in axis.spines.values():
        spine.set_visible(False)
    # Above the column names, which are along the top.
    axis.set_title(title, loc="left", pad=26, fontsize=11, fontweight="medium", color=INK)


def draw(report: dict, path: Path):
    models, forms = report["models"], report["forms"]
    plt.rcParams["font.family"] = ["Inter", "Helvetica Neue", "Arial", "DejaVu Sans"]
    # The cost panel is only there if usage.ts found what the models cost.
    has_usage = any(model.get("usage") for model in models)
    heights = [0.5 * len(models) + 0.6, *([3.2] if has_usage else []), 0.5 * len(forms)]
    figure = plt.figure(figsize=(max(11, 2.2 * len(models) + 5), 3 + sum(heights)), facecolor=WASH)
    grid = figure.add_gridspec(len(heights), 2, height_ratios=heights, width_ratios=[1, 1.5], hspace=0.42, wspace=0.42)
    figure.suptitle(f"Eval results: {report['run']}", x=0.02, ha="left", fontsize=14, color=INK)
    figure.text(0.02, 0.95 if has_usage else 0.945, "Strict: a field counts only if its value is exactly the expected one.", fontsize=9, color=MUTED)

    scores = figure.add_subplot(grid[0, 0])
    card(scores, "Scores by model, all forms together")
    matrix(
        scores,
        [[model[key] for key, _ in SCORES] for model in models],
        [["" for _ in SCORES] for _ in models],
        [short(model["model"]) for model in models],
        [label for _, label in SCORES],
    )

    counts = figure.add_subplot(grid[0, 1])
    card(counts, "Fields by outcome")
    outcomes(counts, models)

    if has_usage:
        cost = figure.add_subplot(grid[1, :])
        card(cost, "Accuracy against cost")
        cost_and_time(cost, models)

    by_form = figure.add_subplot(grid[-1, :])
    card(by_form, "F1 by form, with correct of expected fields under each")
    matrix(
        by_form,
        [[model["forms"][index]["f1"] for model in models] for index in range(len(forms))],
        [
            [
                f"{cell['correct']}/{cell['expectedFilled']}" if cell["hasOutput"] else "no output"
                for cell in (model["forms"][index] for model in models)
            ]
            for index in range(len(forms))
        ],
        [form.removesuffix(".pdf") for form in forms],
        [short(model["model"]) for model in models],
    )

    figure.savefig(path, dpi=160, bbox_inches="tight", pad_inches=0.3, facecolor=WASH)


def main() -> None:
    # Fonts that are not installed are skipped, which matplotlib would otherwise warn about.
    logging.getLogger("matplotlib.font_manager").setLevel(logging.ERROR)
    folder = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).parent.parent / "workspace" / "outputs"
    report = json.loads((folder / "report.json").read_text())
    draw(report, folder / "report.png")
    print(f"Saved {folder / 'report.png'}")


if __name__ == "__main__":
    main()
