"""Generate a self-contained multimodal RGB image + caption dataset for SigLIP experiments.

Creates 96 compositional visual-language classes (6 colors x 4 shapes x 4 regions):
- 960 training image-text pairs (32x32 RGB PNGs + diverse English descriptions)
- 192 held-out test image-text pairs
- 96 zero-shot class prompt templates ("a photo of a {color} {shape} in the {region}")
- dataset/sample_grid.png visual preview for inspection in VS Code

Note: Synthetic geometric scenes created locally for mechanism verification,
not WebLI/LiT or ImageNet/XM3600 benchmark data from Zhai et al. (ICCV 2023).
"""

from __future__ import annotations

import argparse
import json
import math
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

COLORS: dict[str, tuple[int, int, int]] = {
    "red": (225, 58, 52),
    "blue": (52, 112, 228),
    "green": (46, 178, 88),
    "gold": (232, 182, 36),
    "purple": (156, 72, 212),
    "cyan": (38, 188, 204),
}

COLOR_SYNONYMS: dict[str, list[str]] = {
    "red": ["red", "crimson", "bright red"],
    "blue": ["blue", "cobalt", "deep blue"],
    "green": ["green", "emerald", "vivid green"],
    "gold": ["gold", "yellow", "golden"],
    "purple": ["purple", "violet", "vivid purple"],
    "cyan": ["cyan", "teal", "aqua"],
}

SHAPES = ["circle", "square", "triangle", "diamond"]
SHAPE_SYNONYMS: dict[str, list[str]] = {
    "circle": ["circle", "round disk", "circular shape"],
    "square": ["square", "box", "square block"],
    "triangle": ["triangle", "three-sided shape", "triangular form"],
    "diamond": ["diamond", "rhombus", "tilted diamond"],
}

REGIONS: dict[str, tuple[float, float]] = {
    "top-left": (0.28, 0.28),
    "top-right": (0.72, 0.28),
    "bottom-left": (0.28, 0.72),
    "bottom-right": (0.72, 0.72),
}

REGION_SYNONYMS: dict[str, list[str]] = {
    "top-left": ["in the top-left corner", "near the upper left", "at top-left"],
    "top-right": ["in the top-right corner", "near the upper right", "at top-right"],
    "bottom-left": ["in the bottom-left corner", "near the lower left", "at bottom-left"],
    "bottom-right": ["in the bottom-right corner", "near the lower right", "at bottom-right"],
}

TEMPLATES = [
    "a {color} {shape} {region}",
    "an image of a {color} {shape} {region}",
    "there is a {color} {shape} {region}",
    "{region} sits a {color} {shape}",
]


def render_scene(
    color_name: str,
    shape_name: str,
    region_name: str,
    rng: np.random.Generator,
    image_size: int = 32,
) -> Image.Image:
    # Subtle textured dark-neutral background so color/position must be learned visually
    base_bg = rng.integers(24, 46, size=(1, 1, 3), dtype=np.int16)
    yy, xx = np.mgrid[0:image_size, 0:image_size]
    grad = ((xx * int(rng.integers(-6, 7)) + yy * int(rng.integers(-6, 7))) // image_size)[..., None]
    noise = rng.integers(-8, 9, size=(image_size, image_size, 3), dtype=np.int16)
    canvas = np.clip(base_bg + grad + noise, 12, 68).astype(np.uint8)
    img = Image.fromarray(canvas, mode="RGB")
    draw = ImageDraw.Draw(img)

    # 2 faint distractor dots so encoder focuses on the main object
    for _ in range(2):
        dx, dy = int(rng.integers(2, image_size - 2)), int(rng.integers(2, image_size - 2))
        shade = int(rng.integers(65, 95))
        draw.Point if False else draw.rectangle([dx, dy, dx + 1, dy + 1], fill=(shade, shade, shade))

    rx, ry = REGIONS[region_name]
    cx = rx * image_size + float(rng.uniform(-1.8, 1.8))
    cy = ry * image_size + float(rng.uniform(-1.8, 1.8))
    radius = float(rng.uniform(4.8, 6.4))

    base_rgb = np.array(COLORS[color_name], dtype=np.int16)
    jitter_rgb = tuple(int(v) for v in np.clip(base_rgb + rng.integers(-16, 17, size=3), 20, 250))
    outline_rgb = tuple(int(v) for v in np.clip(np.array(jitter_rgb) + 25, 0, 255))

    if shape_name == "circle":
        draw.ellipse([cx - radius, cy - radius, cx + radius, cy + radius], fill=jitter_rgb, outline=outline_rgb)
    elif shape_name == "square":
        r = radius * 0.88
        draw.rectangle([cx - r, cy - r, cx + r, cy + r], fill=jitter_rgb, outline=outline_rgb)
    elif shape_name == "triangle":
        pts = [
            (cx, cy - radius * 1.08),
            (cx - radius * 1.02, cy + radius * 0.88),
            (cx + radius * 1.02, cy + radius * 0.88),
        ]
        draw.polygon(pts, fill=jitter_rgb, outline=outline_rgb)
    elif shape_name == "diamond":
        r = radius * 1.08
        pts = [(cx, cy - r), (cx + r, cy), (cx, cy + r), (cx - r, cy)]
        draw.polygon(pts, fill=jitter_rgb, outline=outline_rgb)
    return img


def make_caption(color_name: str, shape_name: str, region_name: str, rng: np.random.Generator) -> str:
    c_word = COLOR_SYNONYMS[color_name][int(rng.integers(len(COLOR_SYNONYMS[color_name])))]
    s_word = SHAPE_SYNONYMS[shape_name][int(rng.integers(len(SHAPE_SYNONYMS[shape_name])))]
    r_word = REGION_SYNONYMS[region_name][int(rng.integers(len(REGION_SYNONYMS[region_name])))]
    template = TEMPLATES[int(rng.integers(len(TEMPLATES)))]
    return template.format(color=c_word, shape=s_word, region=r_word)


def save_sample_grid(samples: list[dict], root: Path, out_path: Path, cols: int = 6, rows: int = 4) -> None:
    cell = 64
    pad = 6
    width = cols * (cell + pad) + pad
    height = rows * (cell + pad) + pad
    grid = Image.new("RGB", (width, height), (245, 243, 239))
    step = max(1, len(samples) // (cols * rows))
    for idx in range(min(cols * rows, len(samples))):
        item = samples[(idx * step) % len(samples)]
        tile = Image.open(root / item["image"]).resize((cell, cell), Image.Resampling.NEAREST)
        r, c = divmod(idx, cols)
        grid.paste(tile, (pad + c * (cell + pad), pad + r * (cell + pad)))
    grid.save(out_path)


def generate_dataset(
    output_dir: Path,
    seed: int = 42,
    train_per_class: int = 10,
    test_per_class: int = 2,
    image_size: int = 32,
) -> dict:
    rng = np.random.default_rng(seed)
    (output_dir / "images" / "train").mkdir(parents=True, exist_ok=True)
    (output_dir / "images" / "test").mkdir(parents=True, exist_ok=True)

    classes = []
    train_records = []
    test_records = []

    class_id = 0
    for color_name in COLORS:
        for shape_name in SHAPES:
            for region_name in REGIONS:
                prompt = f"a photo of a {color_name} {shape_name} in the {region_name} corner"
                classes.append(
                    {
                        "class_id": class_id,
                        "color": color_name,
                        "shape": shape_name,
                        "region": region_name,
                        "prompt": prompt,
                    }
                )
                for split, count, bucket in [
                    ("train", train_per_class, train_records),
                    ("test", test_per_class, test_records),
                ]:
                    for k in range(count):
                        img = render_scene(color_name, shape_name, region_name, rng, image_size=image_size)
                        rel_path = f"images/{split}/c{class_id:02d}_{k:02d}.png"
                        img.save(output_dir / rel_path)
                        caption = make_caption(color_name, shape_name, region_name, rng)
                        bucket.append(
                            {
                                "image": rel_path,
                                "caption": caption,
                                "class_id": class_id,
                                "color": color_name,
                                "shape": shape_name,
                                "region": region_name,
                            }
                        )
                class_id += 1

    # Shuffle deterministically so mini-batches contain diverse classes
    rng.shuffle(train_records)
    rng.shuffle(test_records)

    (output_dir / "classes.json").write_text(json.dumps(classes, indent=2) + "\n", encoding="utf-8")
    with (output_dir / "train.jsonl").open("w", encoding="utf-8") as f:
        for row in train_records:
            f.write(json.dumps(row) + "\n")
    with (output_dir / "test.jsonl").open("w", encoding="utf-8") as f:
        for row in test_records:
            f.write(json.dumps(row) + "\n")

    save_sample_grid(test_records, output_dir, output_dir / "sample_grid.png")
    manifest = {
        "seed": seed,
        "image_size": image_size,
        "num_classes": len(classes),
        "train_pairs": len(train_records),
        "test_pairs": len(test_records),
        "colors": list(COLORS.keys()),
        "shapes": SHAPES,
        "regions": list(REGIONS.keys()),
    }
    (output_dir / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    return manifest


def main() -> None:
    parser = argparse.ArgumentParser(description="Generate synthetic RGB image-text dataset for SigLIP.")
    parser.add_argument("--output-dir", type=Path, default=Path(__file__).with_name("dataset"))
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--train-per-class", type=int, default=10)
    parser.add_argument("--test-per-class", type=int, default=2)
    args = parser.parse_args()
    manifest = generate_dataset(args.output_dir, args.seed, args.train_per_class, args.test_per_class)
    print(f"Dataset ready at {args.output_dir}: {json.dumps(manifest)}")


if __name__ == "__main__":
    main()
