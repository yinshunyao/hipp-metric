"""审核后算法指标：以人工审核结果为真值，按对象行内配对重算检测/分类/图片级指标。

纯函数，不触库；取数见 MetricStore.list_metric_samples()。口径见
doc/02-dr/04 指标/04.01 审核后算法指标统计.md。
"""

from __future__ import annotations

import math
from typing import Any

DEFAULT_MIN_DET_CONF = 0.0
DEFAULT_IOU_THR = 0.5
DEFAULT_TOP_K = 5


def _text(value: Any) -> str:
    return str(value or "").strip()


def _num(value: Any) -> float | None:
    if value is None or value == "":
        return None
    try:
        out = float(value)
    except (TypeError, ValueError):
        return None
    return out if math.isfinite(out) else None


def _bbox(
    x1: Any, y1: Any, x2: Any, y2: Any
) -> tuple[float, float, float, float] | None:
    vals = [_num(x1), _num(y1), _num(x2), _num(y2)]
    if any(v is None for v in vals):
        return None
    bx1, by1, bx2, by2 = vals  # type: ignore[misc]
    if bx2 <= bx1 or by2 <= by1:
        return None
    return (bx1, by1, bx2, by2)


def _pred_bbox(obj: dict[str, Any]) -> tuple[float, float, float, float] | None:
    return _bbox(obj.get("x1"), obj.get("y1"), obj.get("x2"), obj.get("y2"))


def _review_bbox(obj: dict[str, Any]) -> tuple[float, float, float, float] | None:
    return _bbox(
        obj.get("review_x1"),
        obj.get("review_y1"),
        obj.get("review_x2"),
        obj.get("review_y2"),
    )


def bbox_adjusted(obj: dict[str, Any], eps: float = 0.5) -> bool:
    """审核框相对预测框是否被拖动/缩放（任一边差 > eps 像素）。"""
    pairs = (
        ("x1", "review_x1"),
        ("y1", "review_y1"),
        ("x2", "review_x2"),
        ("y2", "review_y2"),
    )
    for pk, rk in pairs:
        a, b = _num(obj.get(pk)), _num(obj.get(rk))
        if a is None or b is None:
            return False
        if abs(a - b) > eps:
            return True
    return False


def iou(a: tuple[float, float, float, float], b: tuple[float, float, float, float]) -> float:
    ix1, iy1 = max(a[0], b[0]), max(a[1], b[1])
    ix2, iy2 = min(a[2], b[2]), min(a[3], b[3])
    iw, ih = max(0.0, ix2 - ix1), max(0.0, iy2 - iy1)
    inter = iw * ih
    if inter <= 0:
        return 0.0
    union = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - inter
    return inter / union if union > 0 else 0.0


def _rate(numerator: int, denominator: int) -> float:
    if not denominator:
        return 0.0
    return round(numerator / denominator, 4)


def _f1(precision: float, recall: float) -> float:
    if precision + recall <= 0:
        return 0.0
    return round(2 * precision * recall / (precision + recall), 4)


def compute_project_metrics(
    project: dict[str, Any],
    samples: list[dict[str, Any]],
    *,
    min_det_conf: float = DEFAULT_MIN_DET_CONF,
    iou_thr: float = DEFAULT_IOU_THR,
    top_k: int = DEFAULT_TOP_K,
    sample_count: int = 0,
    pending_sample_count: int = 0,
    include_pending: bool = False,
) -> dict[str, Any]:
    """samples: [{id, review_status, orig_object_count, objects: [...]}, ...]"""
    det_tp = det_fp = det_fn = 0
    cls_evaluated = cls_correct = 0
    topk_evaluated = topk_hit = 0
    all_correct = 0
    object_count = 0
    deleted_pred_count = 0
    suppressed_pred_count = 0
    unclassified_fp = 0
    gt_by_class: dict[str, int] = {}
    pred_by_class: dict[str, int] = {}
    tp_by_class: dict[str, int] = {}
    # 分类混淆矩阵：只收「框匹配成功」的对象；漏检/误检/定位失败单独列
    confusion: dict[tuple[str, str], int] = {}
    loc_fail: dict[tuple[str, str], int] = {}
    miss_by_class: dict[str, int] = {}
    extra_by_class: dict[str, int] = {}
    mismatched = 0
    bbox_adjusted_count = 0
    # 审核框来源分布：model / pre_anno / box_copy / manual / ''（存量未记录）
    source_count: dict[str, int] = {}
    # 图片级：只统计已审图片、只认人工审核确认框；报对不校验 IoU
    image_total = image_with_gt = image_hit_any = image_hit_all = 0

    for sample in samples:
        objects = list(sample.get("objects") or [])
        object_count += len(objects)
        pred_rows = sum(1 for o in objects if _text(o.get("pred_name")))
        orig_count = int(sample.get("orig_object_count") or 0)
        deleted = max(0, orig_count - pred_rows)
        deleted_pred_count += deleted
        sample_ok = deleted == 0
        sample_reviewed = _text(sample.get("review_status") or "") != "pending"
        img_gt = img_hit = img_fp = 0
        if deleted and min_det_conf <= 0:
            # 删框类名已不可回溯，只能整体计入误检
            det_fp += deleted
            unclassified_fp += deleted

        for obj in objects:
            pred_name = _text(obj.get("pred_name"))
            review_name = _text(obj.get("review_name"))
            verdict = _text(obj.get("verdict") or "pending")
            src_key = _text(obj.get("source")) or "unknown"
            source_count[src_key] = source_count.get(src_key, 0) + 1
            conf = _num(obj.get("det_conf"))
            below_thr = (
                bool(pred_name)
                and min_det_conf > 0
                and conf is not None
                and conf < min_det_conf
            )
            has_pred = bool(pred_name) and not below_thr
            has_gt = bool(review_name)
            if below_thr:
                suppressed_pred_count += 1
            if has_pred:
                pred_by_class[pred_name] = pred_by_class.get(pred_name, 0) + 1
            if has_gt:
                gt_by_class[review_name] = gt_by_class.get(review_name, 0) + 1
            # 位置/大小被人工改过的模型框：仍按正常框参与 P/R/分类，只额外单独计数
            if pred_name and bbox_adjusted(obj):
                bbox_adjusted_count += 1

            # 图片级报对：检出且类名一致；人工已确认位置，不校验 IoU
            if has_gt:
                img_gt += 1
                if has_pred and verdict != "fail" and pred_name == review_name:
                    img_hit += 1
            if has_pred and (not has_gt or verdict == "fail"):
                img_fp += 1

            matched = False
            if has_pred and has_gt and verdict != "fail":
                box_pred = _pred_bbox(obj)
                box_gt = _review_bbox(obj)
                overlap = (
                    iou(box_pred, box_gt) if box_pred and box_gt else None
                )
                matched = overlap is None or overlap >= iou_thr

            if matched:
                det_tp += 1
                cls_evaluated += 1
                confusion[(review_name, pred_name)] = (
                    confusion.get((review_name, pred_name), 0) + 1
                )
                if pred_name == review_name:
                    cls_correct += 1
                    tp_by_class[pred_name] = tp_by_class.get(pred_name, 0) + 1
                else:
                    mismatched += 1
                    sample_ok = False
            elif has_pred and has_gt:
                # 框保留但判不合格，或定位 IoU 不足：既误检又漏检
                det_fp += 1
                det_fn += 1
                loc_fail[(review_name, pred_name)] = (
                    loc_fail.get((review_name, pred_name), 0) + 1
                )
                sample_ok = False
            elif has_pred:
                det_fp += 1
                extra_by_class[pred_name] = extra_by_class.get(pred_name, 0) + 1
                sample_ok = False
            elif has_gt:
                det_fn += 1
                miss_by_class[review_name] = miss_by_class.get(review_name, 0) + 1
                sample_ok = False

            if has_gt:
                names = [
                    _text(item.get("name"))
                    for item in (obj.get("cls_topk_raw") or [])
                    if isinstance(item, dict)
                ]
                if names:
                    topk_evaluated += 1
                    if review_name in names[:top_k]:
                        topk_hit += 1

        if sample_ok:
            all_correct += 1
        if sample_reviewed:
            image_total += 1
            if img_gt > 0:
                image_with_gt += 1
                if img_hit > 0:
                    image_hit_any += 1
                if img_hit == img_gt and img_fp == 0 and deleted == 0:
                    image_hit_all += 1

    precision = _rate(det_tp, det_tp + det_fp)
    recall = _rate(det_tp, det_tp + det_fn)
    classes = _class_rows(project, gt_by_class, pred_by_class, tp_by_class)
    labels = _ordered_labels(
        project,
        [gt for gt, _ in confusion],
        [pred for _, pred in confusion],
        list(miss_by_class),
        list(extra_by_class),
    )
    idx = {name: i for i, name in enumerate(labels)}
    matrix = [[0 for _ in labels] for _ in labels]
    for (gt, pred), n in confusion.items():
        if gt in idx and pred in idx:
            matrix[idx[gt]][idx[pred]] += n

    return {
        "project_id": project.get("id"),
        "task_type": project.get("task_type"),
        "params": {
            "min_det_conf": min_det_conf,
            "iou_thr": iou_thr,
            "top_k": top_k,
            "include_pending": include_pending,
        },
        "scope": {
            "sample_count": sample_count,
            "reviewed_sample_count": len(samples),
            "pending_sample_count": pending_sample_count,
            "object_count": object_count,
            "gt_count": sum(gt_by_class.values()),
            "pred_count": sum(pred_by_class.values())
            + (deleted_pred_count if min_det_conf <= 0 else 0),
            "deleted_pred_count": deleted_pred_count,
            "suppressed_pred_count": suppressed_pred_count,
            "source_count": source_count,
            "bbox_adjusted_count": bbox_adjusted_count,
        },
        "detection": {
            "tp": det_tp,
            "fp": det_fp,
            "fn": det_fn,
            "precision": precision,
            "recall": recall,
            "f1": _f1(precision, recall),
        },
        "classification": {
            "evaluated": cls_evaluated,
            "correct": cls_correct,
            "accuracy": _rate(cls_correct, cls_evaluated),
            "top_k": top_k,
            "topk_evaluated": topk_evaluated,
            "topk_hit": topk_hit,
            "topk_hit_rate": _rate(topk_hit, topk_evaluated),
        },
        "sample_level": {
            "all_correct": all_correct,
            "all_correct_rate": _rate(all_correct, len(samples)),
        },
        "image_level": {
            "total": image_total,
            "with_gt": image_with_gt,
            "hit_any": image_hit_any,
            "hit_all": image_hit_all,
        },
        "unclassified_fp": unclassified_fp,
        "confusion": {
            "labels": labels,
            "matrix": matrix,
            "miss": [miss_by_class.get(name, 0) for name in labels],
            "extra": [extra_by_class.get(name, 0) for name in labels],
            "pairs": sum(confusion.values()),
            "mismatched": mismatched,
            "loc_fail_total": sum(loc_fail.values()),
        },
        "classes": classes,
    }


def _ordered_labels(project: dict[str, Any], *name_iters: list[str]) -> list[str]:
    """混淆矩阵标签顺序：项目 labels 优先，其后按出现顺序补数据里多出来的类。"""
    names: list[str] = []
    for raw in project.get("labels") or []:
        name = _text(raw)
        if name and name not in names:
            names.append(name)
    for names_iter in name_iters:
        for raw in names_iter:
            name = _text(raw)
            if name and name not in names:
                names.append(name)
    return names


def _class_rows(
    project: dict[str, Any],
    gt_by_class: dict[str, int],
    pred_by_class: dict[str, int],
    tp_by_class: dict[str, int],
) -> list[dict[str, Any]]:
    names: list[str] = []
    for raw in project.get("labels") or []:
        name = _text(raw)
        if name and name not in names:
            names.append(name)
    for source in (gt_by_class, pred_by_class):
        for name in source:
            if name not in names:
                names.append(name)
    rows: list[dict[str, Any]] = []
    for name in names:
        gt = gt_by_class.get(name, 0)
        pred = pred_by_class.get(name, 0)
        tp = tp_by_class.get(name, 0)
        fp = pred - tp
        fn = gt - tp
        class_precision = _rate(tp, tp + fp)
        class_recall = _rate(tp, tp + fn)
        rows.append(
            {
                "name": name,
                "gt": gt,
                "pred": pred,
                "tp": tp,
                "fp": fp,
                "fn": fn,
                "precision": class_precision,
                "recall": class_recall,
                "f1": _f1(class_precision, class_recall),
            }
        )
    rows.sort(key=lambda r: (-r["gt"], -r["pred"], r["name"]))
    return rows
