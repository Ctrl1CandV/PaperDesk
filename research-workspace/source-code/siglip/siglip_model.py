"""PyTorch implementation of SigLIP (Zhai et al., ICCV 2023) and CLIP softmax baseline.

Implements:
1. VisionTransformer (patchify + positional embedding + Pre-LN Transformer + L2-normalized head)
2. TextTransformer (word-level tokenizer + positional embedding + Transformer + L2-normalized head)
3. SigLIPLoss (Paper §3.2 & Algorithm 1: pairwise sigmoid loss with learnable t' = log(10), b = -10)
4. chunked_siglip_loss (Paper §3.3 & Figure 1: ring-permuted device-chunked loss without |B|x|B| matrix)
5. ClipSoftmaxLoss (Paper §3.1: symmetric image->text and text->image InfoNCE softmax loss)
"""

from __future__ import annotations

import math
import re
from typing import Iterable

import torch
import torch.nn as nn
import torch.nn.functional as F


class SimpleTokenizer:
    """Deterministic word-level tokenizer built from training captions and prompts."""

    PAD_ID = 0
    BOS_ID = 1
    EOS_ID = 2
    UNK_ID = 3

    def __init__(self, vocab: dict[str, int] | None = None, max_length: int = 16):
        self.max_length = max_length
        self.vocab = vocab or {"<pad>": 0, "<bos>": 1, "<eos>": 2, "<unk>": 3}

    @classmethod
    def fit(cls, texts: Iterable[str], max_length: int = 16) -> "SimpleTokenizer":
        vocab = {"<pad>": 0, "<bos>": 1, "<eos>": 2, "<unk>": 3}
        for text in texts:
            for token in cls._split(text):
                if token not in vocab:
                    vocab[token] = len(vocab)
        return cls(vocab=vocab, max_length=max_length)

    @staticmethod
    def _split(text: str) -> list[str]:
        return re.findall(r"[a-z0-9]+(?:-[a-z0-9]+)*", text.lower())

    def encode(self, text: str) -> list[int]:
        tokens = [self.vocab.get(tok, self.UNK_ID) for tok in self._split(text)]
        seq = [self.BOS_ID] + tokens[: self.max_length - 2] + [self.EOS_ID]
        if len(seq) < self.max_length:
            seq.extend([self.PAD_ID] * (self.max_length - len(seq)))
        return seq

    def batch_encode(self, texts: Iterable[str], device: torch.device | str = "cpu") -> torch.Tensor:
        return torch.tensor([self.encode(t) for t in texts], dtype=torch.long, device=device)

    @property
    def vocab_size(self) -> int:
        return len(self.vocab)


class VisionTransformer(nn.Module):
    """Compact Vision Transformer (ViT) producing L2-normalized image embeddings x_i."""

    def __init__(
        self,
        image_size: int = 32,
        patch_size: int = 4,
        width: int = 64,
        depth: int = 2,
        heads: int = 4,
        embed_dim: int = 64,
    ):
        super().__init__()
        assert image_size % patch_size == 0, "image_size must be divisible by patch_size"
        num_patches = (image_size // patch_size) ** 2
        self.patch_embed = nn.Conv2d(3, width, kernel_size=patch_size, stride=patch_size)
        self.cls_token = nn.Parameter(torch.zeros(1, 1, width))
        self.pos_embed = nn.Parameter(torch.randn(1, num_patches + 1, width) * 0.02)
        encoder_layer = nn.TransformerEncoderLayer(
            d_model=width,
            nhead=heads,
            dim_feedforward=width * 4,
            dropout=0.0,
            activation="gelu",
            batch_first=True,
            norm_first=True,
        )
        self.encoder = nn.TransformerEncoder(encoder_layer, num_layers=depth, enable_nested_tensor=False)
        self.norm = nn.LayerNorm(width)
        self.head = nn.Linear(width, embed_dim, bias=False)

    def forward(self, images: torch.Tensor) -> torch.Tensor:
        # images: [B, 3, H, W] in [0, 1]
        x = self.patch_embed(images).flatten(2).transpose(1, 2)  # [B, N, width]
        cls = self.cls_token.expand(images.size(0), -1, -1)
        x = torch.cat([cls, x], dim=1) + self.pos_embed
        x = self.norm(self.encoder(x))
        emb = self.head(x[:, 0])
        return F.normalize(emb, p=2, dim=-1)


class TextTransformer(nn.Module):
    """Compact Text Transformer producing L2-normalized text embeddings y_j."""

    def __init__(
        self,
        vocab_size: int,
        max_length: int = 16,
        width: int = 64,
        depth: int = 2,
        heads: int = 4,
        embed_dim: int = 64,
    ):
        super().__init__()
        self.token_embed = nn.Embedding(vocab_size, width, padding_idx=SimpleTokenizer.PAD_ID)
        self.pos_embed = nn.Parameter(torch.randn(1, max_length, width) * 0.02)
        encoder_layer = nn.TransformerEncoderLayer(
            d_model=width,
            nhead=heads,
            dim_feedforward=width * 4,
            dropout=0.0,
            activation="gelu",
            batch_first=True,
            norm_first=True,
        )
        self.encoder = nn.TransformerEncoder(encoder_layer, num_layers=depth, enable_nested_tensor=False)
        self.norm = nn.LayerNorm(width)
        self.head = nn.Linear(width, embed_dim, bias=False)

    def forward(self, token_ids: torch.Tensor) -> torch.Tensor:
        # token_ids: [B, L]
        pad_mask = token_ids == SimpleTokenizer.PAD_ID
        x = self.token_embed(token_ids) + self.pos_embed[:, : token_ids.size(1)]
        x = self.norm(self.encoder(x, src_key_padding_mask=pad_mask))
        valid = (~pad_mask).unsqueeze(-1).float()
        pooled = (x * valid).sum(dim=1) / valid.sum(dim=1).clamp(min=1.0)
        emb = self.head(pooled)
        return F.normalize(emb, p=2, dim=-1)


class DualEncoderModel(nn.Module):
    """Dual-tower Vision-Language model shared identically by SigLIP and Softmax baselines."""

    def __init__(self, vocab_size: int, max_length: int = 16, image_size: int = 32, embed_dim: int = 64):
        super().__init__()
        self.vision = VisionTransformer(image_size=image_size, embed_dim=embed_dim)
        self.text = TextTransformer(vocab_size=vocab_size, max_length=max_length, embed_dim=embed_dim)

    def forward(self, images: torch.Tensor, token_ids: torch.Tensor) -> tuple[torch.Tensor, torch.Tensor]:
        return self.vision(images), self.text(token_ids)


class SigLIPLoss(nn.Module):
    """Pairwise Sigmoid Loss from Zhai et al. (ICCV 2023), §3.2 & Algorithm 1.

    L = - (1 / |B|) * sum_{i=1}^{|B|} sum_{j=1}^{|B|} log sigmoid(z_{ij} * (t * x_i . y_j + b))
    where z_{ii} = +1 (matched pair), z_{ij} = -1 for i != j (unmatched pair),
    t = exp(t') initialized at t' = log(10), and b initialized at -10.
    """

    def __init__(self, init_temp: float = 10.0, init_bias: float = -10.0, learnable_bias: bool = True):
        super().__init__()
        self.t_prime = nn.Parameter(torch.tensor(math.log(init_temp), dtype=torch.float32))
        if learnable_bias:
            self.bias = nn.Parameter(torch.tensor(init_bias, dtype=torch.float32))
        else:
            self.register_buffer("bias", torch.tensor(0.0, dtype=torch.float32))

    @property
    def temperature(self) -> torch.Tensor:
        return torch.exp(self.t_prime)

    def forward(self, zimg: torch.Tensor, ztxt: torch.Tensor) -> torch.Tensor:
        n = zimg.size(0)
        t = self.temperature
        logits = (zimg @ ztxt.T) * t + self.bias
        labels = 2.0 * torch.eye(n, device=zimg.device, dtype=zimg.dtype) - 1.0
        # Numerically stable -log(sigmoid(labels * logits)), normalized by batch size n
        return -F.logsigmoid(labels * logits).sum() / n


def chunked_siglip_loss(
    zimg: torch.Tensor,
    ztxt: torch.Tensor,
    t_prime: torch.Tensor,
    bias: torch.Tensor,
    num_devices: int = 4,
) -> tuple[torch.Tensor, dict[str, int]]:
    """Simulates the memory-efficient chunked distributed implementation (Paper §3.3 & Figure 1).

    Splits global batch |B| across D virtual devices (per-device batch b = |B| / D).
    At any step, each device only materializes a b x b similarity matrix, then ring-swaps
    its text representations to the neighbouring device until all D chunks are visited.
    """
    global_bs = zimg.size(0)
    assert global_bs % num_devices == 0, "Global batch size must be divisible by num_devices"
    local_bs = global_bs // num_devices
    t = torch.exp(t_prime)

    img_shards = list(zimg.chunk(num_devices, dim=0))
    txt_shards = list(ztxt.chunk(num_devices, dim=0))

    device_losses = [torch.zeros((), device=zimg.device, dtype=zimg.dtype) for _ in range(num_devices)]
    peak_elements_per_device = local_bs * local_bs

    for step in range(num_devices):
        for dev_i in range(num_devices):
            # In step 0, dev_i holds its own texts (contains positive diagonal).
            # In step > 0, texts have been ring-permuted from other devices (all negatives).
            txt_origin = (dev_i + step) % num_devices
            logits_chunk = (img_shards[dev_i] @ txt_shards[dev_i].T) * t + bias
            if dev_i == txt_origin:
                labels_chunk = 2.0 * torch.eye(local_bs, device=zimg.device, dtype=zimg.dtype) - 1.0
            else:
                labels_chunk = -torch.ones((local_bs, local_bs), device=zimg.device, dtype=zimg.dtype)
            device_losses[dev_i] = device_losses[dev_i] - F.logsigmoid(labels_chunk * logits_chunk).sum()

        # Collective ring-permute: swap text shards to neighbour device for next iteration
        txt_shards = txt_shards[1:] + txt_shards[:1]

    # Cross-device sum divided by global batch size |B|
    total_loss = torch.stack(device_losses).sum() / global_bs
    stats = {
        "global_batch_size": global_bs,
        "num_devices": num_devices,
        "per_device_batch": local_bs,
        "full_matrix_elements": global_bs * global_bs,
        "chunked_peak_matrix_elements_per_device": peak_elements_per_device,
        "memory_reduction_factor": (global_bs * global_bs) // peak_elements_per_device,
    }
    return total_loss, stats


class ClipSoftmaxLoss(nn.Module):
    """Standard symmetric softmax contrastive loss (CLIP / InfoNCE, Paper §3.1)."""

    def __init__(self, init_temp: float = 10.0):
        super().__init__()
        self.t_prime = nn.Parameter(torch.tensor(math.log(init_temp), dtype=torch.float32))

    @property
    def temperature(self) -> torch.Tensor:
        return torch.exp(self.t_prime)

    def forward(self, zimg: torch.Tensor, ztxt: torch.Tensor) -> torch.Tensor:
        n = zimg.size(0)
        logits = (zimg @ ztxt.T) * self.temperature
        targets = torch.arange(n, device=zimg.device)
        loss_i2t = F.cross_entropy(logits, targets)
        loss_t2i = F.cross_entropy(logits.T, targets)
        return 0.5 * (loss_i2t + loss_t2i)
