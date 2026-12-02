"""Educational SigLIP-style loss demo on a generated image-text dataset.

This is a small NumPy experiment. It does not reproduce Google's model,
pretraining data, training recipe, or reported benchmark results.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np


def make_dataset(seed: int = 7, examples_per_concept: int = 96):
    rng = np.random.default_rng(seed)
    concepts = 8
    latent_size = 6
    feature_size = 16
    prototypes = rng.normal(size=(concepts, latent_size))
    image_map = rng.normal(size=(latent_size, feature_size))
    text_map = rng.normal(size=(latent_size, feature_size))
    labels = np.repeat(np.arange(concepts), examples_per_concept)
    latent = prototypes[labels] + rng.normal(scale=0.28, size=(len(labels), latent_size))
    images = latent @ image_map + rng.normal(scale=0.32, size=(len(labels), feature_size))
    captions = latent @ text_map + rng.normal(scale=0.32, size=(len(labels), feature_size))
    order = rng.permutation(len(labels))
    images, captions = images[order], captions[order]
    split = int(len(labels) * 0.8)
    return (images[:split], captions[:split]), (images[split:], captions[split:])


def normalize(values: np.ndarray):
    norms = np.maximum(np.linalg.norm(values, axis=1, keepdims=True), 1e-8)
    return values / norms, norms


def sigmoid(values: np.ndarray):
    return 1.0 / (1.0 + np.exp(-np.clip(values, -30, 30)))


def loss_and_gradient(image_vectors, text_vectors, kind: str):
    batch = len(image_vectors)
    logits = 10.0 * image_vectors @ text_vectors.T
    if kind == 'sigmoid':
        # Negative initialization compensates for the many more negative
        # image-text pairs than positive pairs in a batch.
        logits = logits - 10.0
    diagonal = np.eye(batch, dtype=np.float64)
    if kind == 'sigmoid':
        targets = 2.0 * diagonal - 1.0
        signed = targets * logits
        # SigLIP scales the sum over all candidate pairs by the batch size.
        # Dividing by batch**2 would make the signal shrink too quickly as the
        # comparison set grows and is not the loss normalization used here.
        loss = np.logaddexp(0.0, -signed).sum() / batch
        gradient = -targets * sigmoid(-signed) / batch
    else:
        row_logits = logits - logits.max(axis=1, keepdims=True)
        row_probs = np.exp(row_logits)
        row_probs /= row_probs.sum(axis=1, keepdims=True)
        column_logits = logits - logits.max(axis=0, keepdims=True)
        column_probs = np.exp(column_logits)
        column_probs /= column_probs.sum(axis=0, keepdims=True)
        row_loss = -np.log(np.maximum(np.diag(row_probs), 1e-12)).mean()
        column_loss = -np.log(np.maximum(np.diag(column_probs), 1e-12)).mean()
        loss = (row_loss + column_loss) / 2.0
        gradient = ((row_probs - diagonal) + (column_probs - diagonal)) / (2.0 * batch)
    return float(loss), gradient


def retrieval_accuracy(image_vectors, text_vectors):
    scores = image_vectors @ text_vectors.T
    targets = np.arange(len(scores))
    image_to_text = np.mean(scores.argmax(axis=1) == targets)
    text_to_image = np.mean(scores.argmax(axis=0) == targets)
    return float((image_to_text + text_to_image) / 2.0)


def run(kind: str, seed: int, epochs: int, output: Path):
    (train_images, train_text), (test_images, test_text) = make_dataset(seed)
    rng = np.random.default_rng(seed + 100)
    feature_size, embedding_size = train_images.shape[1], 8
    image_encoder = rng.normal(scale=0.12, size=(feature_size, embedding_size))
    text_encoder = rng.normal(scale=0.12, size=(feature_size, embedding_size))
    learning_rate = 0.04
    batch_size = 64

    def encoded(image_data, text_data):
        return normalize(image_data @ image_encoder)[0], normalize(text_data @ text_encoder)[0]

    initial = retrieval_accuracy(*encoded(test_images, test_text))
    history = []
    for epoch in range(epochs):
        order = rng.permutation(len(train_images))
        losses = []
        for start in range(0, len(order), batch_size):
            batch_ids = order[start:start + batch_size]
            raw_image = train_images[batch_ids] @ image_encoder
            raw_text = train_text[batch_ids] @ text_encoder
            image_vectors, image_norm = normalize(raw_image)
            text_vectors, text_norm = normalize(raw_text)
            loss, grad_logits = loss_and_gradient(image_vectors, text_vectors, kind)
            grad_image = (grad_logits @ text_vectors) * 10.0
            grad_text = (grad_logits.T @ image_vectors) * 10.0
            grad_image = (grad_image - image_vectors * np.sum(grad_image * image_vectors, axis=1, keepdims=True)) / image_norm
            grad_text = (grad_text - text_vectors * np.sum(grad_text * text_vectors, axis=1, keepdims=True)) / text_norm
            image_encoder -= learning_rate * (train_images[batch_ids].T @ grad_image)
            text_encoder -= learning_rate * (train_text[batch_ids].T @ grad_text)
            losses.append(loss)
        current_accuracy = retrieval_accuracy(*encoded(test_images, test_text))
        history.append({'epoch': epoch + 1, 'loss': float(np.mean(losses)), 'test_retrieval_accuracy': current_accuracy})

    result = {
        'experiment': 'generated synthetic image-text pairs; 8 concepts; no downloaded data',
        'method': 'pairwise sigmoid loss' if kind == 'sigmoid' else 'symmetric softmax contrastive loss',
        'seed': seed,
        'train_examples': len(train_images),
        'test_examples': len(test_images),
        'feature_dimensions': feature_size,
        'embedding_dimensions': embedding_size,
        'initial_test_top1_retrieval': initial,
        'final_test_top1_retrieval': history[-1]['test_retrieval_accuracy'],
        'epochs': epochs,
        'history': history,
        'scope': 'A teaching comparison of objectives, not an exact SigLIP reproduction or a paper benchmark result.',
    }
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(json.dumps({key: value for key, value in result.items() if key != 'history'}, ensure_ascii=False, indent=2))


def main():
    parser = argparse.ArgumentParser(description='Train small linear image/text encoders on generated paired data.')
    parser.add_argument('--loss', choices=['sigmoid', 'softmax'], default='sigmoid')
    parser.add_argument('--seed', type=int, default=7)
    parser.add_argument('--epochs', type=int, default=60)
    parser.add_argument('--output', type=Path, default=Path(__file__).with_name('result-sigmoid.json'))
    args = parser.parse_args()
    run(args.loss, args.seed, args.epochs, args.output)


if __name__ == '__main__':
    main()
