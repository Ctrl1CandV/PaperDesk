# SigLIP 导读第 1 版（r1）核对记录

## 1. 固定原文与阅读范围

- **论文标题：** *Sigmoid Loss for Language Image Pre-Training*
- **作者与机构：** Xiaohua Zhai, Basil Mustafa, Alexander Kolesnikov, Lucas Beyer（Google DeepMind, Zürich, Switzerland）
- **正式发表渠道：** ICCV 2023（CCF-A，CVF Open Access 收录）
- **固定版本与地址：** `arXiv:2303.15343v4`（2023-03-27 首交 v1，2023-09-27 修订 v4），固定 PDF：`https://arxiv.org/pdf/2303.15343v4`（共 17 页）
- **实际通读范围：** 正文 §1–§5（第 1–10 页）、致谢（第 10 页）、参考文献（第 11–13 页）、附录 A–E（第 14–16 页）完整通读；附录 F 模型卡（第 17 页）浏览范围与结构。

## 2. 原图与原表核查清单

### 裁切并亲眼核验后随文展示的 5 张原图
1. **图 1（PDF 第 3 页，`assets/siglip/figure-1-chunked-loss.webp`）：** 4 倍缩放渲染裁切，包含 `(a)–(d)` 四栏 3 设备（Device 1–3）、全局批量 12、$4\times 4$ 亮黄色活动块、`33% / 66% / ✓` 进度条、`Cross Device Σ` 与四段英文子图注，边缘完整无裁断。
2. **图 2（PDF 第 4 页，`assets/siglip/figure-2-batch-scaling.webp`）：** 4 倍缩放渲染裁切，`SigLiT`（18B）、`SigLIP`（9B）、`mSigLIP`（30B）三联曲线、坐标轴与图例清晰完整。
3. **图 4（PDF 第 6 页，`assets/siglip/figure-4-finetune-wd.webp`）：** 4 倍缩放渲染裁切，上下两栏 `INet 0-shot` 与 `INet 10-shot` 对比 `from-scratch`、`fine-tune`、`fine-tune w/o enc.wd`。
4. **图 5（PDF 第 6 页，`assets/siglip/figure-5-beta2-stability.webp`）：** 4 倍缩放渲染裁切，上中下三栏 `Loss L`、`||∇w L||`、`||Δw||` 对比 $\beta_2=0.999$ 与 $\beta_2=0.95$。
5. **图 6（PDF 第 7 页，`assets/siglip/figure-6-negative-masking.webp`）：** 4 倍缩放渲染裁切，左中右三栏 `ImageNet 0-shot`、`Learned bias`、`Average logit of pos and neg`，覆盖 `1:16k` 至 `1:1.6` 四种遮罩策略。

### 打开渲染页核查但未随文复制为图片的图表
- **图 3（PDF 第 5 页）：** 核对了 8k 与 262k 在 450M、900M、3000M、18000M 样本下的交汇反转趋势。
- **图 7（PDF 第 9 页）：** 核对了 `Image`、`Text`、`Batch`、`Image & Text`、`Image, Text & Batch` 五种噪声破坏下 M 规模模型的曲线。
- **表 1（PDF 第 1 页）：** 打开 `page-1.png` 亲眼核对了第 1–2 行的蓝色雪花图标（冻结公开权重 `B/8`、`g/14`）、第 3 行的解锁锁头图标（公开权重 `B/16`）以及第 4–5 行的无图标随机初始化。
- **表 2–9（PDF 第 5、8、9、14–16 页）：** 逐项核对了正文引用的全部单元格数字。

## 3. 核心机制与实验数字逐项对照表

| 导读说法 | 固定原文位置 | 核对结果 |
|---|---|---|
| 对称 softmax 损失公式、$t=\exp(t')$、ViT 与 Transformer 双塔 $L_2$ 归一化 | §3.1，PDF 第 3 页 | 一致 |
| 逐对打分 `logits = dot(zimg, ztxt.T) * t + b`，标签 $+1/-1$，总损失除以批量 $n=\lvert\mathcal{B}\rvert$，初始化 $t'=\log 10, b=-10$ | Algorithm 1（第 2 页）与 §3.2（第 3 页） | 一致（并注明 §3.2 正文公式提取 $z_{ij}$ 时漏写 $b$ 的负号） |
| 分块分布式三重求和，单卡相似度元素从 $\lvert\mathcal{B}\rvert^2$ 降至 $b^2=(\lvert\mathcal{B}\rvert/D)^2$，无 `all-gather` | §3.3 与图 1，PDF 第 3–4 页 | 一致 |
| 4 张 TPU-v4 跑 Base 模型时，CLIP 最大装 2048 批量，SigLIP 可装 4096 | §4.2，PDF 第 5 页 | 一致 |
| SigLiT 18B 样本从 512 扩至 1M 批量：32k 为 84.6%，256k 峰值 84.7%，1024k 为 84.7%；原版 LiT 用 10 倍大的 g 文本塔为 85.2% | §4.1（第 4–5 页）与附录表 8（第 15 页） | 一致 |
| SigLIP WebLI 英文 3B/9B：512 批量 51.5 vs 47.7，1k 批量 57.3 vs 53.2；9B 下 Sigmoid 32k 见顶 73.4%，Softmax 98k 见顶 73.2%，307k 降至 71.6 / 72.6 | §4.2（第 5 页）与附录表 5（第 14 页） | 一致 |
| SigLiT 4 张 TPU-v4：冻结 B/8 + L*(12层) 32k 训 1 天（65k 步，Lion）表内 79.8 / 正文 79.7%；冻结 g/14 + L 20k 训 2 天（107k 步）84.5% | 表 1（第 1 页）与 §4.4（第 6 页） | 一致，已如实说明 79.8 与 79.7% 差异 |
| 解锁微调公开 ViT-AugReg-B/16（0.1 倍学习率，16 芯片，16k 批量）：关闭预训练权重衰减三天达 71.0% | 表 1（第 1 页）、§4.5 与图 4（第 6–7 页） | 一致 |
| Adam / Adafactor 二阶矩 $\beta_2$ 从 0.999 降至 0.95 抑制梯度范数尖峰引发的崩溃 | §4.7 与图 5，PDF 第 6–8 页 | 一致 |
| 多语言 mSigLIP 250k 词表配瓶颈维度 $K=96$（$W=768$）仅降约 0.5%；30B 样本 32k 批量 XM3600 36 语言平均 T→I 达 34.9%（超 4B ViT-e LiT 的 28.5%），扩训版 `*32k` 达 42.6%（I→T 54.1%，中文 T→I 46.8%） | §4.3、§4.6、表 2（第 5–7 页）与表 9（第 16 页） | 一致 |
| 公开模型对比（40B + 5B 高分微调）：SigLIP B/196 76.2%、L/576 82.1%、SO(400M)/729 达 83.2%（ImageNet）与 82.9%（ObjectNet） | §4.6 与表 3，PDF 第 7–8 页 | 一致 |
| 偏置与温度初始化消融（Base, 8k, 900M）：无偏置 62.0%，$b=-10, t'=\log 10$ 达 63.0%，$b=0, t'=\log 10$ 为 61.7%，$b=0, t'=\log 1$ 跌至 53.7% | §4.9 与表 4，PDF 第 9 页 | 一致 |
| 5 次随机种子均值标准差：Softmax Adafactor $69.9\pm 0.1\%$，Sigmoid Adafactor $70.1\pm 0.2\%$，Sigmoid AdamW $70.3\pm 0.1\%$ | 附录 C 与表 7，PDF 第 14 页 | 一致 |

## 4. 发现的原文细节问题

1. **§3.2 公式符号笔误：** 第 3 页左栏 §3.2 独立公式写为 $e^{z_{ij}(-t\mathbf{x}_i\cdot\mathbf{y}_j + b)}$，与第 2 页 Algorithm 1 第 9–11 行 `logits = dot(zimg, ztxt.T) * t + b`、`l = -sum(log_sigmoid(labels * logits)) / n` 在 $b$ 的符号上相反；结合下文“初始化 $b=-10$ 以接近负例主导的先验”及本地实测验证，Algorithm 1 的 $-z_{ij}(t\mathbf{x}_i\cdot\mathbf{y}_j + b)$ 才是正确形式。
2. **表 1 首行尾数差异：** 第 1 页表 1 第一行 `INet-0` 列印为 `79.8`，而表注及第 6 页 §4.4 正文均写为 `79.7%`。导读两处数字均已交代。
3. **§4.6 检索方向笔误：** 第 7 页右栏第 16–17 行写为 `zero-shot image-to-text (I→T) retrieval, text-to-image (I→T) retrieval`，第二个括号误印成了 `(I→T)`，表 3 表头印为正确的 `T → I`。

## 5. 未核对范围与教学材料边界

- 未重新运行 Google 内部私有数据集 WebLI、LiT 上的训练，也未独立复测表 3 中外部基线（OpenCLIP、EVA-CLIP、CLIPA-v2）的原始评测脚本。
- 被引背景文献（CLIP、CPC、LiT、FLIP、ViT、PaLI、XM3600、SoViT）仅核对论文身份与摘要级角色说明。
- 导读中的 **M-4** 手算例子与 `research-workspace/source-code/siglip/` 下的 96 类 $32\times 32$ 合成几何图文实验均为本地自建教学验证材料，实验结果由本地 `.venv` 实测生成并写入 `results/summary.json`。
