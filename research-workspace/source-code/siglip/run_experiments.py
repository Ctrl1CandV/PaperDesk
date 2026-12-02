"""One-click SigLIP demonstration suite for group meeting presentation in VS Code.

Runs:
1. Dataset generation (960 train + 192 test 32x32 RGB image-text pairs across 96 visual concepts)
2. Paper §3.3 & Fig. 1 chunked distributed loss equivalence check (4 virtual devices, 16x smaller matrix)
3. Small-batch comparison (BS=16): SigLIP (b0=-10) vs Softmax CLIP
4. Medium-batch comparison (BS=64): SigLIP (b0=-10) vs Softmax CLIP vs SigLIP w/o bias shift (b0=0, §4.9 Table 4)
5. Exports results/summary.json and results/comparison_curves.png
"""

from __future__ import annotations

import json
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

from generate_dataset import generate_dataset
from train_siglip import train_experiment, verify_chunked_equivalence


def plot_curves(runs: dict[str, dict], out_path: Path) -> None:
    fig, axes = plt.subplots(1, 3, figsize=(14.5, 4.3), dpi=160)

    # Panel 1: BS=16 vs BS=64 Zero-shot 96-way accuracy
    ax = axes[0]
    styles = [
        ("siglip_bs16", "SigLIP (BS=16, b₀=-5)", "#87394c", "-"),
        ("softmax_bs16", "Softmax (BS=16)", "#47609a", "--"),
        ("siglip_bs64", "SigLIP (BS=64, b₀=-6)", "#c4516c", "-."),
        ("softmax_bs64", "Softmax (BS=64)", "#6f88c2", ":"),
    ]
    for key, label, color, ls in styles:
        hist = runs[key]["history"]
        ax.plot([h["epoch"] for h in hist], [h["zeroshot_96way_acc"] for h in hist], label=label, color=color, linestyle=ls, linewidth=2.0)
    ax.set_title("96-Class Zero-Shot Accuracy (%)")
    ax.set_xlabel("Epoch")
    ax.set_ylabel("Accuracy (%)")
    ax.grid(True, alpha=0.25)
    ax.legend(fontsize=8.5, loc="lower right")

    # Panel 2: Bias initialization ablation (Paper §4.9 Table 4) — accuracy
    ax2 = axes[1]
    for key, label, color, ls in [
        ("siglip_bs64", "SigLIP (b₀ = -6, batch-prior)", "#87394c", "-"),
        ("siglip_bs64_b10", "SigLIP (b₀ = -10, 32k default)", "#2c6f73", "-."),
        ("siglip_bs64_b0", "SigLIP (b₀ = 0, uncalibrated)", "#d97706", "--"),
        ("siglip_bs64_nobias", "SigLIP (no bias term)", "#6b7280", ":"),
    ]:
        hist = runs[key]["history"]
        ax2.plot([h["epoch"] for h in hist], [h["zeroshot_96way_acc"] for h in hist], label=label, color=color, linestyle=ls, linewidth=2.0)
    ax2.set_title("Bias Initialization Ablation (§4.9, BS=64)")
    ax2.set_xlabel("Epoch")
    ax2.set_ylabel("96-Class Zero-Shot Acc (%)")
    ax2.grid(True, alpha=0.25)
    ax2.legend(fontsize=8.0, loc="lower right")

    # Panel 3: Early optimization gradient norm spike without negative bias
    ax3 = axes[2]
    for key, label, color, ls in [
        ("siglip_bs64", "SigLIP (b₀ = -6)", "#87394c", "-"),
        ("siglip_bs64_b10", "SigLIP (b₀ = -10)", "#2c6f73", "-."),
        ("siglip_bs64_b0", "SigLIP (b₀ = 0)", "#d97706", "--"),
        ("siglip_bs64_nobias", "SigLIP (no bias)", "#6b7280", ":"),
    ]:
        hist = runs[key]["history"]
        ax3.plot([h["epoch"] for h in hist], [h["mean_grad_norm"] for h in hist], label=label, color=color, linestyle=ls, linewidth=2.0)
    ax3.set_title("Mean Gradient Norm per Epoch")
    ax3.set_xlabel("Epoch")
    ax3.set_ylabel("||∇L||₂")
    ax3.grid(True, alpha=0.25)
    ax3.legend(fontsize=8.5, loc="upper right")

    fig.tight_layout()
    out_path.parent.mkdir(parents=True, exist_ok=True)
    fig.savefig(out_path)
    plt.close(fig)


def main() -> None:
    root = Path(__file__).resolve().parent
    dataset_dir = root / "dataset"
    results_dir = root / "results"
    results_dir.mkdir(parents=True, exist_ok=True)

    print("Step 1/3: Preparing synthetic 32x32 RGB image-text dataset...")
    manifest = generate_dataset(dataset_dir, seed=42)
    print(f"  -> {manifest['train_pairs']} train pairs, {manifest['test_pairs']} test pairs across {manifest['num_classes']} concepts.")

    print("\nStep 2/3: Verifying Paper §3.3 & Fig. 1 chunked distributed SigLIP loss...")
    chunk_check = verify_chunked_equivalence(seed=7, global_batch=64, num_devices=4)
    print(
        f"  -> Full loss={chunk_check['full_loss']:.6f}, Chunked loss={chunk_check['chunked_loss']:.6f}, "
        f"|Δloss|={chunk_check['abs_loss_diff']:.2e}, max|Δgrad|={chunk_check['max_grad_diff']:.2e}, "
        f"peak matrix per device reduced {chunk_check['memory_reduction_factor']}x ({chunk_check['full_matrix_elements']} -> {chunk_check['chunked_peak_matrix_elements_per_device']} entries)."
    )

    print("\nStep 3/3: Running controlled ViT + Text Transformer experiments...")
    epochs = 60
    runs = {
        "siglip_bs16": train_experiment(
            dataset_dir, loss_kind="sigmoid", batch_size=16, epochs=epochs, lr=4.0e-3, init_bias=-5.0, use_bias=True, seed=42,
            output_file=results_dir / "siglip_bs16.json",
        ),
        "softmax_bs16": train_experiment(
            dataset_dir, loss_kind="softmax", batch_size=16, epochs=epochs, lr=4.0e-3, seed=42,
            output_file=results_dir / "softmax_bs16.json",
        ),
        "siglip_bs64": train_experiment(
            dataset_dir, loss_kind="sigmoid", batch_size=64, epochs=epochs, lr=4.5e-3, init_bias=-6.0, use_bias=True, seed=42,
            output_file=results_dir / "siglip_bs64.json",
        ),
        "softmax_bs64": train_experiment(
            dataset_dir, loss_kind="softmax", batch_size=64, epochs=epochs, lr=4.5e-3, seed=42,
            output_file=results_dir / "softmax_bs64.json",
        ),
        "siglip_bs64_b10": train_experiment(
            dataset_dir, loss_kind="sigmoid", batch_size=64, epochs=epochs, lr=4.5e-3, init_bias=-10.0, use_bias=True, seed=42,
            output_file=results_dir / "siglip_bs64_b10.json",
        ),
        "siglip_bs64_b0": train_experiment(
            dataset_dir, loss_kind="sigmoid", batch_size=64, epochs=epochs, lr=4.5e-3, init_bias=0.0, use_bias=True, seed=42,
            output_file=results_dir / "siglip_bs64_b0.json",
        ),
        "siglip_bs64_nobias": train_experiment(
            dataset_dir, loss_kind="sigmoid", batch_size=64, epochs=epochs, lr=4.5e-3, use_bias=False, seed=42,
            output_file=results_dir / "siglip_bs64_nobias.json",
        ),
    }

    plot_path = results_dir / "comparison_curves.png"
    plot_curves(runs, plot_path)

    summary_rows = {}
    for key, run in runs.items():
        fm = run["final_metrics"]
        summary_rows[key] = {
            "loss_kind": run["loss_kind"],
            "batch_size": run["batch_size"],
            "init_bias": run["init_bias"],
            "use_bias": run["use_bias"],
            "first_step_grad_norm": run["first_step_grad_norm"],
            "final_zeroshot_96way_acc": fm["zeroshot_96way_acc"],
            "best_zeroshot_96way_acc": run["best_zeroshot_96way_acc"],
            "final_semantic_r1_avg": fm["semantic_r1_avg"],
            "final_pair_r5_avg": fm["pair_r5_avg"],
            "final_temperature": fm["temperature"],
            "final_bias": fm["bias"],
            "elapsed_seconds": run["elapsed_seconds"],
        }

    summary = {
        "dataset": manifest,
        "chunked_loss_verification": chunk_check,
        "runs": summary_rows,
        "curves_plot": "results/comparison_curves.png",
    }
    (results_dir / "summary.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print("\n================ FINAL EXPERIMENT SUMMARY ================")
    print(f"{'Setting':<22} | {'1st ||∇||':>9} | {'0-shot%':>8} | {'Sem R@1%':>8} | {'Pair R@5%':>9} | {'Final t':>7} | {'Final b':>7}")
    print("-" * 86)
    for key, s in summary_rows.items():
        b_txt = f"{s['final_bias']:7.2f}" if s["final_bias"] is not None else "    n/a"
        print(
            f"{key:<22} | {s['first_step_grad_norm']:9.3f} | {s['final_zeroshot_96way_acc']:7.2f}% | "
            f"{s['final_semantic_r1_avg']:7.2f}% | {s['final_pair_r5_avg']:8.2f}% | {s['final_temperature']:7.2f} | {b_txt}"
        )
    print(f"\nSaved summary -> {results_dir / 'summary.json'}")
    print(f"Saved curves  -> {plot_path}")


if __name__ == "__main__":
    main()
