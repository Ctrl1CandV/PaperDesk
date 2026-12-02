"""Train and evaluate SigLIP vs Softmax CLIP on the local RGB image-text dataset."""

from __future__ import annotations

import argparse
import json
import random
import time
from pathlib import Path

import numpy as np
import torch
from PIL import Image
from torch.utils.data import DataLoader, Dataset

from generate_dataset import generate_dataset
from siglip_model import (
    ClipSoftmaxLoss,
    DualEncoderModel,
    SigLIPLoss,
    SimpleTokenizer,
    chunked_siglip_loss,
)


class ImageTextPairDataset(Dataset):
    def __init__(self, root: Path, split: str, tokenizer: SimpleTokenizer):
        self.root = root
        self.tokenizer = tokenizer
        lines = (root / f"{split}.jsonl").read_text(encoding="utf-8").strip().splitlines()
        self.records = [json.loads(line) for line in lines]
        # Preload compact 32x32 RGB PNGs into RAM so training measures model compute, not disk I/O
        self.images = []
        self.tokens = []
        self.class_ids = []
        for rec in self.records:
            arr = np.asarray(Image.open(root / rec["image"]).convert("RGB"), dtype=np.float32) / 255.0
            self.images.append(torch.from_numpy(arr).permute(2, 0, 1))
            self.tokens.append(torch.tensor(tokenizer.encode(rec["caption"]), dtype=torch.long))
            self.class_ids.append(int(rec["class_id"]))

    def __len__(self) -> int:
        return len(self.records)

    def __getitem__(self, index: int):
        return self.images[index], self.tokens[index], self.class_ids[index]


def set_seed(seed: int) -> None:
    random.seed(seed)
    np.random.seed(seed)
    torch.manual_seed(seed)


def verify_chunked_equivalence(seed: int = 7, global_batch: int = 64, num_devices: int = 4) -> dict:
    set_seed(seed)
    zimg = torch.nn.functional.normalize(torch.randn(global_batch, 64), dim=-1).requires_grad_(True)
    ztxt = torch.nn.functional.normalize(torch.randn(global_batch, 64), dim=-1).requires_grad_(True)
    criterion = SigLIPLoss(init_temp=10.0, init_bias=-10.0)

    loss_full = criterion(zimg, ztxt)
    grads_full = torch.autograd.grad(loss_full, [zimg, ztxt, criterion.t_prime, criterion.bias])

    zimg_c = zimg.detach().clone().requires_grad_(True)
    ztxt_c = ztxt.detach().clone().requires_grad_(True)
    t_c = criterion.t_prime.detach().clone().requires_grad_(True)
    b_c = criterion.bias.detach().clone().requires_grad_(True)
    loss_chunked, mem_stats = chunked_siglip_loss(zimg_c, ztxt_c, t_c, b_c, num_devices=num_devices)
    grads_chunked = torch.autograd.grad(loss_chunked, [zimg_c, ztxt_c, t_c, b_c])

    loss_diff = float(torch.abs(loss_full - loss_chunked).item())
    max_grad_diff = max(float(torch.max(torch.abs(a - b)).item()) for a, b in zip(grads_full, grads_chunked))
    return {
        "full_loss": round(float(loss_full.item()), 6),
        "chunked_loss": round(float(loss_chunked.item()), 6),
        "abs_loss_diff": loss_diff,
        "max_grad_diff": max_grad_diff,
        **mem_stats,
    }


@torch.no_grad()
def evaluate(
    model: DualEncoderModel,
    test_dataset: ImageTextPairDataset,
    class_prompt_tokens: torch.Tensor,
    device: torch.device,
) -> dict[str, float]:
    model.eval()
    images = torch.stack(test_dataset.images).to(device)
    tokens = torch.stack(test_dataset.tokens).to(device)
    class_ids = torch.tensor(test_dataset.class_ids, dtype=torch.long, device=device)

    zimg, ztxt = model(images, tokens)
    sim = zimg @ ztxt.T  # [N_test, N_test]

    # Note: multiple test pairs share the same underlying visual concept (2 per class).
    # We report both exact-instance R@1/R@5 and semantic class-matched R@1, plus 96-way zero-shot accuracy!
    n = sim.size(0)
    exact_targets = torch.arange(n, device=device)
    i2t_top5 = sim.topk(5, dim=1).indices
    t2i_top5 = sim.T.topk(5, dim=1).indices

    i2t_r1_exact = float((i2t_top5[:, 0] == exact_targets).float().mean().item())
    t2i_r1_exact = float((t2i_top5[:, 0] == exact_targets).float().mean().item())
    i2t_r5_exact = float((i2t_top5 == exact_targets.unsqueeze(1)).any(dim=1).float().mean().item())
    t2i_r5_exact = float((t2i_top5 == exact_targets.unsqueeze(1)).any(dim=1).float().mean().item())

    # Semantic retrieval R@1 (retrieved caption/image describes the exact same color+shape+region)
    i2t_sem_r1 = float((class_ids[i2t_top5[:, 0]] == class_ids).float().mean().item())
    t2i_sem_r1 = float((class_ids[t2i_top5[:, 0]] == class_ids).float().mean().item())

    # 96-way zero-shot classification using prompt templates ("a photo of a {color} {shape} in the {region} corner")
    zprompts = model.text(class_prompt_tokens.to(device))  # [96, D]
    zs_preds = (zimg @ zprompts.T).argmax(dim=1)
    zeroshot_acc = float((zs_preds == class_ids).float().mean().item())

    return {
        "zeroshot_96way_acc": round(zeroshot_acc * 100.0, 2),
        "semantic_r1_avg": round(0.5 * (i2t_sem_r1 + t2i_sem_r1) * 100.0, 2),
        "i2t_semantic_r1": round(i2t_sem_r1 * 100.0, 2),
        "t2i_semantic_r1": round(t2i_sem_r1 * 100.0, 2),
        "pair_r1_avg": round(0.5 * (i2t_r1_exact + t2i_r1_exact) * 100.0, 2),
        "pair_r5_avg": round(0.5 * (i2t_r5_exact + t2i_r5_exact) * 100.0, 2),
    }


def train_experiment(
    dataset_dir: Path,
    loss_kind: str = "sigmoid",
    batch_size: int = 32,
    epochs: int = 25,
    lr: float = 1.5e-3,
    beta2: float = 0.95,
    init_temp: float = 10.0,
    init_bias: float = -10.0,
    use_bias: bool = True,
    seed: int = 42,
    output_file: Path | None = None,
    verbose: bool = True,
) -> dict:
    if not (dataset_dir / "manifest.json").exists():
        generate_dataset(dataset_dir, seed=42)

    set_seed(seed)
    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")

    train_lines = (dataset_dir / "train.jsonl").read_text(encoding="utf-8").strip().splitlines()
    classes = json.loads((dataset_dir / "classes.json").read_text(encoding="utf-8"))
    corpus = [json.loads(line)["caption"] for line in train_lines] + [c["prompt"] for c in classes]
    tokenizer = SimpleTokenizer.fit(corpus, max_length=16)

    train_ds = ImageTextPairDataset(dataset_dir, "train", tokenizer)
    test_ds = ImageTextPairDataset(dataset_dir, "test", tokenizer)
    prompt_tokens = tokenizer.batch_encode([c["prompt"] for c in classes])

    generator = torch.Generator().manual_seed(seed)
    loader = DataLoader(train_ds, batch_size=batch_size, shuffle=True, drop_last=True, generator=generator)

    model = DualEncoderModel(vocab_size=tokenizer.vocab_size, max_length=16, image_size=32, embed_dim=64).to(device)
    if loss_kind == "sigmoid":
        criterion = SigLIPLoss(init_temp=init_temp, init_bias=init_bias, learnable_bias=use_bias).to(device)
    else:
        criterion = ClipSoftmaxLoss(init_temp=init_temp).to(device)

    # Paper §4.7: beta2 = 0.95 stabilizes transformer contrastive pre-training against gradient norm spikes.
    # Scalar logit scale/bias parameters have no weight decay and use a higher lr so they adapt within tens of epochs.
    encoder_decay, encoder_nodecay = [], []
    for name, p in model.named_parameters():
        if p.ndim < 2 or "pos_embed" in name or "cls_token" in name:
            encoder_nodecay.append(p)
        else:
            encoder_decay.append(p)
    criterion_params = list(criterion.parameters())
    params = encoder_decay + encoder_nodecay + criterion_params
    optimizer = torch.optim.AdamW(
        [
            {"params": encoder_decay, "lr": lr, "weight_decay": 1e-4},
            {"params": encoder_nodecay, "lr": lr, "weight_decay": 0.0},
            {"params": criterion_params, "lr": lr * 10.0, "weight_decay": 0.0},
        ],
        betas=(0.9, beta2),
    )
    total_steps = epochs * len(loader)
    warmup_steps = max(1, int(0.1 * total_steps))

    def lr_lambda(step: int) -> float:
        if step < warmup_steps:
            return float(step + 1) / float(warmup_steps)
        progress = (step - warmup_steps) / max(1, total_steps - warmup_steps)
        return 0.5 * (1.0 + np.cos(np.pi * progress))

    scheduler = torch.optim.lr_scheduler.LambdaLR(optimizer, lr_lambda)

    initial_metrics = evaluate(model, test_ds, prompt_tokens, device)
    history = []
    start_time = time.perf_counter()
    first_step_grad_norm = None

    if verbose:
        tag = f"{loss_kind} (BS={batch_size}" + (f", b0={init_bias if use_bias else 'off'})" if loss_kind == "sigmoid" else ")")
        print(f"\n=== Training {tag} on {device} | train={len(train_ds)}, test={len(test_ds)}, classes={len(classes)} ===")
        print(f"{'Epoch':>5} | {'Loss':>8} | {'GradNorm':>8} | {'0-shot%':>8} | {'Sem R@1%':>8} | {'Pair R@5%':>9} | {'t':>6} | {'b':>7}")
        print("-" * 76)

    for epoch in range(1, epochs + 1):
        model.train()
        criterion.train()
        batch_losses = []
        grad_norms = []
        for images, tokens, _ in loader:
            images, tokens = images.to(device), tokens.to(device)
            optimizer.zero_grad()
            zimg, ztxt = model(images, tokens)
            loss = criterion(zimg, ztxt)
            loss.backward()
            grad_norm = float(torch.nn.utils.clip_grad_norm_(params, max_norm=50.0).item())
            if first_step_grad_norm is None:
                first_step_grad_norm = round(grad_norm, 4)
            optimizer.step()
            scheduler.step()
            batch_losses.append(float(loss.item()))
            grad_norms.append(grad_norm)

        metrics = evaluate(model, test_ds, prompt_tokens, device)
        cur_t = round(float(criterion.temperature.item()), 3)
        cur_b = round(float(criterion.bias.item()), 3) if hasattr(criterion, "bias") else None
        row = {
            "epoch": epoch,
            "train_loss": round(float(np.mean(batch_losses)), 4),
            "mean_grad_norm": round(float(np.mean(grad_norms)), 4),
            "temperature": cur_t,
            "bias": cur_b,
            **metrics,
        }
        history.append(row)
        if verbose and (epoch == 1 or epoch % 5 == 0 or epoch == epochs):
            b_str = f"{cur_b:7.2f}" if cur_b is not None else "    n/a"
            print(
                f"{epoch:5d} | {row['train_loss']:8.4f} | {row['mean_grad_norm']:8.3f} | "
                f"{row['zeroshot_96way_acc']:7.2f}% | {row['semantic_r1_avg']:7.2f}% | "
                f"{row['pair_r5_avg']:8.2f}% | {cur_t:6.2f} | {b_str}"
            )

    elapsed = round(time.perf_counter() - start_time, 2)
    result = {
        "loss_kind": loss_kind,
        "batch_size": batch_size,
        "epochs": epochs,
        "lr": lr,
        "beta2": beta2,
        "init_temp": init_temp,
        "init_bias": init_bias if (loss_kind == "sigmoid" and use_bias) else None,
        "use_bias": use_bias if loss_kind == "sigmoid" else False,
        "seed": seed,
        "device": str(device),
        "elapsed_seconds": elapsed,
        "train_pairs": len(train_ds),
        "test_pairs": len(test_ds),
        "num_classes": len(classes),
        "vocab_size": tokenizer.vocab_size,
        "first_step_grad_norm": first_step_grad_norm,
        "initial_metrics": initial_metrics,
        "final_metrics": history[-1],
        "best_zeroshot_96way_acc": max(h["zeroshot_96way_acc"] for h in history),
        "history": history,
        "scope_note": "Controlled local ViT+Transformer experiment on generated 32x32 RGB geometric scenes; verifies loss mechanics and bias initialization, not paper WebLI/ImageNet benchmarks.",
    }
    if output_file is not None:
        output_file.parent.mkdir(parents=True, exist_ok=True)
        output_file.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return result


def main() -> None:
    parser = argparse.ArgumentParser(description="Train Mini-SigLIP or Mini-CLIP on local RGB image-text pairs.")
    parser.add_argument("--dataset-dir", type=Path, default=Path(__file__).with_name("dataset"))
    parser.add_argument("--loss", choices=["sigmoid", "softmax"], default="sigmoid")
    parser.add_argument("--batch-size", type=int, default=32)
    parser.add_argument("--epochs", type=int, default=25)
    parser.add_argument("--lr", type=float, default=1.5e-3)
    parser.add_argument("--beta2", type=float, default=0.95)
    parser.add_argument("--init-temp", type=float, default=10.0)
    parser.add_argument("--init-bias", type=float, default=-10.0)
    parser.add_argument("--no-bias", action="store_true", help="Disable learnable bias in sigmoid loss (ablation)")
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--verify-chunked", action="store_true", help="Verify §3.3 chunked distributed loss equivalence")
    parser.add_argument("--output", type=Path, default=None)
    args = parser.parse_args()

    if args.verify_chunked:
        check = verify_chunked_equivalence()
        print("Chunked SigLIP (§3.3 & Fig. 1) numerical check:", json.dumps(check, ensure_ascii=False))

    out = args.output or (Path(__file__).with_name("results") / f"single-{args.loss}-bs{args.batch_size}.json")
    res = train_experiment(
        dataset_dir=args.dataset_dir,
        loss_kind=args.loss,
        batch_size=args.batch_size,
        epochs=args.epochs,
        lr=args.lr,
        beta2=args.beta2,
        init_temp=args.init_temp,
        init_bias=args.init_bias,
        use_bias=not args.no_bias,
        seed=args.seed,
        output_file=out,
        verbose=True,
    )
    print(f"\nSaved run summary -> {out} ({res['elapsed_seconds']}s)")


if __name__ == "__main__":
    main()
