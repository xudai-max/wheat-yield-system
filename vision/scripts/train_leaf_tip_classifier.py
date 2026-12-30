"""C1 苗期叶尖计数原型训练脚本：绿色骨架端点候选 + TinyCNN 32x32 图像块二分类器。

数据：LeafTip-RN 公开测试集小样本 16 张 × 2048/2559/2896 JPG + MAT 点标注
（The-Zhou-Lab/LeafTip-RN，MIT；EBI BioImage Archive S-BIAD2891，CC0）。
划分：12 张训练（484/485/487/511/540/542/543/544/597/598/600/601），
      4 张验证（483/539/596/602）；阈值在验证集上选取、指标也在同一验证集上计算，
      属于原型阶段的小样本流程验证，不代表泛化精度。

用法（anaconda 环境，需 torch / opencv / scipy / numpy）：
    D:\\dev\\sdk\\anaconda3\\python.exe -u vision/scripts/train_leaf_tip_classifier.py

产物（写到 D:\\datasets\\wheat\\seedling_experiment\\）：
    leaftip_cnn.pt       # TinyCNN 权重（约 66 KB，不入库）
    leaftip_model.json   # 推荐概率阈值 + 验证集指标（视觉服务自动读取）

说明：该脚本为单次实验脚本，数据路径与超参写在文件常量中；如需在新数据上复现，
请调整 SAMPLE / OUT / VAL 后运行。
"""
import json
import pathlib
import time

import cv2
import numpy as np
import torch
import torch.nn as nn
from scipy.io import loadmat
from scipy.ndimage import label as cc_label

SAMPLE = pathlib.Path(r'D:\datasets\wheat\leaftip_sample')
OUT = pathlib.Path(r'D:\datasets\wheat\seedling_experiment')
VAL = {'483', '539', '596', '602'}
PATCH = 32
HALF = PATCH // 2

torch.set_num_threads(4)
rng = np.random.RandomState(42)


def skeletonize(mask):
    skel = np.zeros(mask.shape, np.uint8)
    element = cv2.getStructuringElement(cv2.MORPH_CROSS, (3, 3))
    temp = mask.astype(np.uint8) * 255
    while True:
        eroded = cv2.erode(temp, element)
        opened = cv2.dilate(eroded, element)
        skel = cv2.bitwise_or(skel, cv2.subtract(temp, opened))
        temp = eroded
        if cv2.countNonZero(temp) == 0:
            break
    return skel > 0


def candidates(bgr):
    rgb = cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB).astype(np.float32) / 255.0
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    exg = cv2.GaussianBlur(2 * g - r - b, (3, 3), 0)
    mask = (exg > 0.03).astype(np.uint8)
    mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, np.ones((2, 2), np.uint8))
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8))
    skel = skeletonize(mask)
    nb = cv2.filter2D(skel.astype(np.float32), -1, np.ones((3, 3), np.float32), borderType=cv2.BORDER_CONSTANT) - skel.astype(np.float32)
    ys, xs = np.nonzero(skel & (nb <= 1))
    skel_lbl, _ = cc_label(skel, structure=np.ones((3, 3)))
    comp_size = np.bincount(skel_lbl.ravel())[skel_lbl[ys, xs]]
    mask_lbl, _ = cc_label(mask, structure=np.ones((3, 3)))
    mask_comp_size = np.bincount(mask_lbl.ravel())[mask_lbl[ys, xs]]
    keep = (comp_size >= 12) & (mask_comp_size >= 20)
    return np.stack([xs[keep], ys[keep]], axis=1).astype(np.int32)


def get_patches(bgr, pts):
    pad = cv2.copyMakeBorder(bgr, HALF, HALF, HALF, HALF, cv2.BORDER_REPLICATE)
    patches = np.empty((len(pts), PATCH, PATCH, 3), dtype=np.uint8)
    for i, (x, y) in enumerate(pts):
        patches[i] = pad[y:y + PATCH, x:x + PATCH][:, :, ::-1]  # RGB
    return patches


def gt_points(mat_path):
    info = loadmat(str(mat_path), simplify_cells=True)['image_info']
    return np.asarray(info['location'], dtype=np.float32).reshape(-1, 2)


class TinyCNN(nn.Module):
    def __init__(self):
        super().__init__()
        self.net = nn.Sequential(
            nn.Conv2d(3, 16, 3, padding=1), nn.BatchNorm2d(16), nn.ReLU(), nn.MaxPool2d(2),
            nn.Conv2d(16, 32, 3, padding=1), nn.BatchNorm2d(32), nn.ReLU(), nn.MaxPool2d(2),
            nn.Conv2d(32, 32, 3, padding=1), nn.BatchNorm2d(32), nn.ReLU(),
            nn.AdaptiveAvgPool2d(1), nn.Flatten(), nn.Linear(32, 1),
        )

    def forward(self, x):
        return self.net(x).squeeze(1)


def nms(points, scores, radius=14.0):
    order = np.argsort(-scores)
    chosen = []
    for idx in order:
        p = points[idx]
        if all((p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 > radius ** 2 for c, _ in chosen):
            chosen.append((p, float(scores[idx])))
    return chosen


def main():
    t0 = time.time()
    data = {}
    for img_path in sorted(SAMPLE.glob('*.jpg')):
        mat_path = img_path.with_suffix('.mat')
        if not mat_path.exists():
            continue
        stem = img_path.stem
        bgr = cv2.imread(str(img_path))
        pts = candidates(bgr)
        patches = get_patches(bgr, pts)
        gt = gt_points(mat_path)
        d = np.sqrt(((pts[:, None, :] - gt[None, :, :]) ** 2).sum(-1))
        nearest = d.argmin(axis=0)
        cand_d = d.min(axis=1)
        y = np.zeros(len(pts), dtype=np.float32)
        for j in range(len(gt)):
            idx = int(nearest[j])
            if cand_d[idx] <= 16:
                y[idx] = 1.0
        print(f'{stem} cand={len(pts)} gt={len(gt)} pos={int(y.sum())} t={time.time()-t0:.1f}s', flush=True)
        data[stem] = dict(pts=pts, patches=patches, gt=gt, y=y, split=('val' if stem in VAL else 'train'))

    # Build balanced training set: all positives + 3x negatives
    tr_items = [(s, i) for s in data if data[s]['split'] == 'train' for i in range(len(data[s]['pts']))]
    pos = [(s, i) for s, i in tr_items if data[s]['y'][i] > 0.5]
    neg = [(s, i) for s, i in tr_items if data[s]['y'][i] <= 0.5]
    neg_sel = [neg[j] for j in rng.choice(len(neg), size=min(len(neg), len(pos) * 3), replace=False)]
    train_items = pos + neg_sel
    rng.shuffle(train_items)
    X = np.stack([data[s]['patches'][i] for s, i in train_items]).astype(np.float32) / 255.0
    X = np.transpose(X, (0, 3, 1, 2))  # NCHW
    Y = np.array([data[s]['y'][i] for s, i in train_items], dtype=np.float32)
    print('train samples', len(X), 'pos', int(Y.sum()), 'neg', int(len(Y) - Y.sum()), 'load t=', round(time.time() - t0, 1), flush=True)

    model = TinyCNN()
    pos_weight = torch.tensor([max(1.0, (len(Y) - Y.sum()) / max(1.0, Y.sum()))])
    criterion = nn.BCEWithLogitsLoss(pos_weight=pos_weight)
    opt = torch.optim.Adam(model.parameters(), lr=2e-3)
    batch = 128
    for epoch in range(60):
        model.train()
        idx = rng.permutation(len(X))
        total = 0.0
        for start in range(0, len(X), batch):
            b = idx[start:start + batch]
            xb = torch.from_numpy(X[b])
            yb = torch.from_numpy(Y[b])
            # random horizontal/vertical flip augmentation
            if rng.rand() < 0.5:
                xb = torch.flip(xb, dims=[3])
            if rng.rand() < 0.5:
                xb = torch.flip(xb, dims=[2])
            opt.zero_grad()
            out = model(xb)
            loss = criterion(out, yb)
            loss.backward()
            opt.step()
            total += float(loss.item()) * len(b)
        print(f'epoch {epoch + 1}/60 loss={total / len(X):.4f} t={time.time()-t0:.1f}s', flush=True)

    model.eval()
    probs = {}
    with torch.no_grad():
        for s in sorted(data):
            if data[s]['split'] != 'val':
                continue
            pts = data[s]['pts']
            x = torch.from_numpy(data[s]['patches'].astype(np.float32) / 255.0).permute(0, 3, 1, 2)
            probs[s] = torch.sigmoid(model(x)).numpy()
    best = None
    for thresh in [0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9]:
        maes = []; rels = []; recs = []; precs = []
        print('--- threshold', thresh, flush=True)
        for s in sorted(probs):
            pts = data[s]['pts']; gt = data[s]['gt']
            prob = probs[s]
            mask = prob >= thresh
            chosen = nms(pts[mask], prob[mask])
            pred = np.array([c[0] for c in chosen]) if chosen else np.zeros((0, 2))
            if len(pred):
                dd = np.sqrt(((gt[:, None, :] - pred[None, :, :]) ** 2).sum(-1))
                rec = int((dd.min(1) <= 16).sum())
                prec = int((dd.min(0) <= 16).sum())
            else:
                rec = prec = 0
            mae = abs(len(pred) - len(gt)); rel = mae / len(gt)
            maes.append(mae); rels.append(rel); recs.append(rec / len(gt)); precs.append(prec / max(1, len(pred)))
            print(f'  {s} gt={len(gt)} pred={len(pred)} err={len(pred)-len(gt):+d} recall={rec}/{len(gt)}={rec/len(gt):.2f} prec={prec}/{max(1,len(pred))}={prec/max(1,len(pred)):.2f}', flush=True)
        m = float(np.mean(maes)); r = float(np.mean(rels)); rc = float(np.mean(recs)); pr = float(np.mean(precs))
        print(f'  val count MAE={m:.1f} rel={r:.3f} recall={rc:.2f} precision={pr:.2f}', flush=True)
        if best is None or r < best[0]:
            best = (r, thresh, m, rc, pr)
    print('BEST', best, flush=True)
    OUT.mkdir(parents=True, exist_ok=True)
    torch.save(model.state_dict(), OUT / 'leaftip_cnn.pt')
    meta = {
        'model_version': 'leaftip-skel-cnn-v1',
        'count_basis': 'LEAF_TIP',
        'patch_size': PATCH,
        'threshold': best[1],
        'val_metrics': {'count_mae': best[2], 'mean_relative_error': best[0], 'recall_at_16px': best[3], 'precision_at_16px': best[4]},
        'note': '骨架端点候选 + TinyCNN 32x32 叶尖分类器；LeafTip-RN 16 张样例小样本原型，仅流程验证',
    }
    (OUT / 'leaftip_model.json').write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding='utf-8')
    print('saved model t=', round(time.time() - t0, 1), flush=True)


if __name__ == '__main__':
    main()
