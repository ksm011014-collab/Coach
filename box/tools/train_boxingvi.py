import argparse
from collections import Counter
import hashlib
import json
from pathlib import Path

import joblib
import numpy as np
from openpyxl import load_workbook
import sklearn
from sklearn.ensemble import ExtraTreesClassifier
from sklearn.metrics import accuracy_score, classification_report, confusion_matrix, f1_score
from sklearn.model_selection import LeaveOneGroupOut


CLASSES = ['Cross', 'Jab', 'Lead Hook', 'Lead Uppercut', 'Rear Hook', 'Rear Uppercut']


def read_annotations(path):
    workbook = load_workbook(path, read_only=True, data_only=True)
    sheet = workbook.active
    sheet.reset_dimensions()
    records = []
    try:
        for row_number, row in enumerate(sheet.values, 1):
            if not row or row[0] is None:
                continue
            cells = [cell for cell in row if cell is not None]
            if not cells or not isinstance(cells[0], (int, float)):
                continue
            if len(cells) < 3 or not isinstance(cells[1], (int, float)) or not isinstance(cells[2], str):
                raise ValueError(f'{path.name}:{row_number}: invalid annotation')
            label = cells[2].strip().title()
            if label not in CLASSES:
                raise ValueError(f'{path.name}:{row_number}: unknown label {label}')
            records.append((cells[0], cells[1], label))
    finally:
        workbook.close()
    return records


def features_for_clip(clip):
    if not np.isfinite(clip).all():
        raise ValueError('nonfinite_pose')
    valid = np.any(clip != 0, axis=(1, 2))
    pose = clip[valid].astype(np.float32)
    if len(pose) < 2:
        raise ValueError('too_few_frames')
    hips = pose[:, [11, 12]].mean(axis=1)
    shoulders = pose[:, [5, 6]].mean(axis=1)
    scale = float(np.median(np.linalg.norm(shoulders - hips, axis=1)))
    if scale < 1e-4:
        raise ValueError('degenerate_torso')
    normalized = ((pose[:, 5:17] - hips[:, None]) / scale).reshape(len(pose), -1)
    source_time = np.linspace(0, 1, len(pose))
    target_time = np.linspace(0, 1, 16)
    sampled = np.stack([
        np.interp(target_time, source_time, normalized[:, coordinate])
        for coordinate in range(normalized.shape[1])
    ], axis=1)
    velocity = np.diff(sampled, axis=0)
    return np.concatenate([
        sampled.ravel(), velocity.mean(axis=0), velocity.std(axis=0),
        np.abs(velocity).max(axis=0),
    ]).astype(np.float32)


def classifier():
    return ExtraTreesClassifier(
        n_estimators=200, min_samples_leaf=2, class_weight='balanced',
        random_state=42, n_jobs=4,
    )


def main():
    parser = argparse.ArgumentParser(description='Train an experimental BoxingVI clip classifier.')
    parser.add_argument('--data', type=Path, default=Path('artifacts/boxingvi/data'))
    parser.add_argument('--output', type=Path, default=Path('artifacts/boxingvi/baseline'))
    args = parser.parse_args()
    features, labels, groups, hashes, sample_ids = [], [], [], [], []
    audit, skipped_clips = [], []
    for path in sorted((args.data / 'Skeleton_data').glob('*.npy')):
        poses = np.load(path, allow_pickle=False)
        annotations = read_annotations(args.data / 'Annotation_files' / f'{path.stem}.xlsx')
        entry = {'video': path.stem, 'shape': list(poses.shape), 'annotations': len(annotations)}
        if poses.ndim != 4 or poses.shape[1:] != (25, 17, 2) or len(poses) != len(annotations):
            entry['excluded'] = 'Not aligned presegmented 25-frame COCO XY clips; frame mapping unverified'
            audit.append(entry)
            continue
        entry['labels'] = dict(Counter(record[2] for record in annotations))
        audit.append(entry)
        for index, (clip, annotation) in enumerate(zip(poses, annotations)):
            try:
                feature = features_for_clip(clip)
            except ValueError as error:
                skipped_clips.append({'video': path.stem, 'index': index, 'reason': str(error)})
                continue
            features.append(feature)
            labels.append(annotation[2])
            groups.append(path.stem)
            hashes.append(hashlib.sha256(clip.tobytes()).hexdigest())
            sample_ids.append(f'{path.stem}:{index}')
    features = np.asarray(features)
    labels, groups, hashes = np.asarray(labels), np.asarray(groups), np.asarray(hashes)
    if len(np.unique(groups)) < 3 or set(labels) != set(CLASSES):
        raise ValueError('Insufficient independent video groups or missing classes')
    predictions = np.empty(len(labels), dtype=labels.dtype)
    majority_predictions = np.empty_like(predictions)
    folds = []
    for train, validation in LeaveOneGroupOut().split(features, labels, groups):
        original_train_count = len(train)
        train = train[~np.isin(hashes[train], hashes[validation])]
        if set(labels[train]) != set(CLASSES):
            raise ValueError('Training fold has missing classes')
        model = classifier()
        model.fit(features[train], labels[train])
        predictions[validation] = model.predict(features[validation])
        majority_predictions[validation] = Counter(labels[train]).most_common(1)[0][0]
        fold = {
            'held_out_video': str(groups[validation][0]), 'train_clips': len(train),
            'validation_clips': len(validation),
            'cross_group_duplicates_removed': original_train_count - len(train),
            'accuracy': accuracy_score(labels[validation], predictions[validation]),
            'macro_f1': f1_score(labels[validation], predictions[validation], labels=CLASSES, average='macro', zero_division=0),
        }
        folds.append(fold)
        print(json.dumps(fold), flush=True)
    args.output.mkdir(parents=True, exist_ok=True)
    final_model = classifier()
    final_model.fit(features, labels)
    model_path = args.output / 'model.joblib'
    joblib.dump({'model': final_model, 'classes': CLASSES, 'feature_version': 'coco_xy_hip_torso_resample16_v1'}, model_path)
    restored = joblib.load(model_path)
    if not np.array_equal(final_model.predict(features[:32]), restored['model'].predict(features[:32])):
        raise ValueError('Saved model round-trip verification failed')
    report = {
        'purpose': 'Experimental presegmented punch classification, not real-time detection or technique scoring',
        'evaluation': 'Leave-one-video-out; athlete identities unverified; not official paper split',
        'samples': len(labels), 'classes': CLASSES, 'class_counts': dict(Counter(labels.tolist())),
        'accuracy': accuracy_score(labels, predictions),
        'macro_f1': f1_score(labels, predictions, labels=CLASSES, average='macro', zero_division=0),
        'majority_baseline_accuracy': accuracy_score(labels, majority_predictions),
        'mean_video_accuracy': float(np.mean([fold['accuracy'] for fold in folds])),
        'classification_report': classification_report(labels, predictions, labels=CLASSES, output_dict=True, zero_division=0),
        'confusion_matrix': confusion_matrix(labels, predictions, labels=CLASSES).tolist(),
        'folds': folds, 'data_audit': audit, 'skipped_clips': skipped_clips,
        'versions': {'numpy': np.__version__, 'sklearn': sklearn.__version__},
        'model_sha256': hashlib.sha256(model_path.read_bytes()).hexdigest(),
        'limitations': [
            'Public download has V1-V10, unlike the paper description of 20 videos.',
            'V6 excluded because it has unsegmented coordinates and unverified frame mapping.',
            'Clip-to-label order assumes row order within matching video files; counts checked.',
            'No athlete IDs: video disjointness does not establish subject disjointness.',
            'No idle/background class or posture-error labels.',
            'AlphaPose XY features require adaptation and camera validation for MediaPipe.',
            'Commercial use rights have not been established.',
            'Final saved model is fitted on all usable data; reported metrics are out-of-fold only.',
        ],
    }
    (args.output / 'report.json').write_text(json.dumps(report, indent=2), encoding='utf-8')
    (args.output / 'predictions.json').write_text(json.dumps([
        {'sample': sample, 'label': str(label), 'prediction': str(prediction)}
        for sample, label, prediction in zip(sample_ids, labels, predictions)
    ], indent=2), encoding='utf-8')
    print(json.dumps({key: report[key] for key in ['samples', 'accuracy', 'macro_f1', 'majority_baseline_accuracy']}), flush=True)


if __name__ == '__main__':
    main()
