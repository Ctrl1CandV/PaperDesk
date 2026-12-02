# SigLIP 源码实现与本地图文对齐实验

本目录对应论文 **《Sigmoid Loss for Language Image Pre-Training》**（Zhai 等，ICCV 2023，`arXiv:2303.15343v4`），用于在 VS Code 中现场演示 SigLIP 的双塔架构、逐对 Sigmoid 损失、分布式分块（Chunked）无 `all-gather` 计算，以及可学习负偏置 $b$ 的消融实验。

## 目录结构与论文对应关系

| 文件 / 目录 | 作用 | 对应原论文位置 |
|---|---|---|
| `siglip_model.py` | `VisionTransformer` + `TextTransformer` 双塔编码器、`SigLIPLoss`、`chunked_siglip_loss`、`ClipSoftmaxLoss` | §3.1 式 (1)、§3.2 算法 1、§3.3 与图 1 |
| `generate_dataset.py` | 生成 96 类组合视觉概念（6 种颜色 × 4 种形状 × 4 个方位）的 $32\times 32$ RGB 图像与多样化英文描述（960 训练对 + 192 测试对） | 自建可控多模态数据（预览见 `dataset/sample_grid.png`） |
| `train_siglip.py` | 单次训练与评测入口（支持切换 `sigmoid` / `softmax`、批量大小、初始偏置 $b_0$、$\beta_2=0.95$、分块等价性检验） | §4.2、§4.7、§4.9 表 4 |
| `run_experiments.py` | 一键完整实验套件：生成数据 → 检验分块损失数值与梯度等价 → 跑 Sigmoid / Softmax / 偏置消融并输出 `results/summary.json` 与曲线图 `results/comparison_curves.png` | §3.3 图 1、§4.2 图 2、§4.9 表 4 |
| `train_synthetic.py` | 极简纯 NumPy 8 概念线性投影脚本（无需 PyTorch，秒级验证梯度方向） | §3.1–§3.2 最小矩阵版 |

## 在 VS Code 中现场运行（给导师演示）

本目录已配置 `.vscode/settings.json` 与 `.vscode/launch.json`，自动绑定本地虚拟环境 `.venv\Scripts\python.exe`（已安装 PyTorch、NumPy、Pillow、Matplotlib，无需联网下载数据或权重）。

### 方式一：按 `F5` 直接启动调试配置
打开左侧 **运行和调试（Run and Debug）**，提供 3 个预设项：
1. **快速演示：单次训练 SigLIP + 分块等价验证**（约 45 秒）：先验证 4 设备分块计算与全矩阵计算的前向损失差 $<10^{-6}$、峰值相似度矩阵缩小 $16\times$，随后实时打印 60 轮训练中 96 类零样本分类准确率从 $\sim 1\%$ 升至 $\sim 79\%$、配对检索 R@5 升至 $>95\%$。
2. **快速对照：单次训练 CLIP Softmax**（约 45 秒）：相同双塔、相同数据与随机种子下的对称 Softmax 对照。
3. **完整消融套件**（`run_experiments.py`）：一次跑完 `BS=16` / `BS=64` 对比与偏置 $b_0$ 消融，自动重绘 `results/comparison_curves.png`。

### 方式二：在 VS Code 终端手动运行命令

```powershell
# 1. 查看合成的 32x32 RGB 图文数据集（或重新生成）
.\.venv\Scripts\python.exe generate_dataset.py

# 2. 单跑一次 SigLIP（含 §3.3 图 1 分块分布式等价性检验，约 45 秒）
.\.venv\Scripts\python.exe train_siglip.py --loss sigmoid --batch-size 32 --epochs 60 --lr 0.004 --init-bias -6.0 --verify-chunked

# 3. 对照消融：去掉负偏置初始化（b0 = 0），观察第 1 步梯度范数暴涨 30 倍以上（对应论文 §3.2 与 §4.9 表 4）
.\.venv\Scripts\python.exe train_siglip.py --loss sigmoid --batch-size 64 --epochs 60 --lr 0.0045 --init-bias 0.0

# 4. 运行全部对照并生成三联对比曲线图 results/comparison_curves.png
.\.venv\Scripts\python.exe run_experiments.py
```

## 实验边界说明

本目录的数据集是本地程序化渲染的 $32\times 32$ 几何场景图像与模板化英文句子，模型为轻量双层 ViT 与 Transformer。实验用于真实运行并验证：(1) 逐对 Sigmoid 损失与分块环状交换（图 1）在数值和梯度上严格等价；(2) 正负对严重失衡时，缺少负偏置初始化（$b_0=0$ 或无偏置）会在初始步引发剧烈梯度冲击并拖慢收敛。它不复现原论文在私有 WebLI / LiT 数十亿图文对与 TPU-v4 集群上的大规模预训练分数。
