"""C1: проверка декодера ONNX на признаках официального SAM 2.1 (отдельное временное Python-окружение)."""
import argparse
import json
import os
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image
import torch
from sam2.build_sam import build_sam2
from sam2.sam2_image_predictor import SAM2ImagePredictor

ROOT = Path(__file__).resolve().parent.parent
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--checkpoint', type=Path, required=True)
checkpoint = parser.parse_args().checkpoint
torch.set_num_threads(6)
model = build_sam2('configs/sam2.1/sam2.1_hiera_s.yaml', checkpoint, device='cpu')
predictor = SAM2ImagePredictor(model)
session = ort.InferenceSession(str(ROOT / 'public/models/_trial/sam2-mask/prompt_encoder_mask_decoder_fp16.onnx'), providers=['CPUExecutionProvider'])
report = []
with torch.inference_mode():
    rows = json.loads((ROOT / 'e2e/out/cut-benchmark-sam2-mask.json').read_text())['rows']
    for row in rows[:1] if os.environ.get('CUT_REFERENCE_DETAIL') else rows:
        image = np.asarray(Image.open(ROOT / f'e2e/fixtures/cut/{row["id"]}.jpg').convert('RGB'))
        predictor.set_image(image)
        f = predictor._features
        emb = [x[0:1] for x in f['high_res_feats']] + [f['image_embed'][0:1]]
        prior = None
        max_error, min_iou = 0, 1
        for i, p in enumerate(row['points']):
            coords = torch.tensor([[[p['x'] * 1024, p['y'] * 1024]]], dtype=torch.float32)
            labels = torch.tensor([[p['label']]], dtype=torch.int64)
            sparse, dense = model.sam_prompt_encoder(points=(coords, labels), boxes=None, masks=prior)
            args = dict(image_embeddings=emb[2], image_pe=model.sam_prompt_encoder.get_dense_pe(), sparse_prompt_embeddings=sparse, dense_prompt_embeddings=dense, repeat_image=False, high_res_features=emb[:2])
            single, single_scores, _, _ = model.sam_mask_decoder(**args, multimask_output=False)
            multi, multi_scores, _, _ = model.sam_mask_decoder(**args, multimask_output=True)
            masks = torch.cat([single, multi], dim=1).clamp(-32, 32).numpy()
            scores = torch.cat([single_scores, multi_scores], dim=1).numpy()
            padded_coords = coords.numpy()[:, None]
            padded_labels = labels.numpy()[:, None]
            feeds = {f'image_embeddings.{j}': t.numpy() for j, t in enumerate(emb)}
            feeds.update(input_points=padded_coords, input_labels=padded_labels, input_masks=np.zeros((1, 1, 256, 256), dtype=np.float32) if prior is None else prior.numpy(), has_mask_input=np.array([0 if prior is None else 1], dtype=np.float32))
            outputs = dict(zip([x.name for x in session.get_outputs()], session.run(None, feeds)))
            actual = outputs['pred_masks']
            error = float(np.max(np.abs(masks - actual)))
            a, b = masks > 0, actual > 0
            overlap = float(np.logical_and(a, b).sum() / max(1, np.logical_or(a, b).sum()))
            if os.environ.get('CUT_REFERENCE_DETAIL'):
                print('step', i + 1, 'max', np.max(np.abs(masks - actual), axis=(0, 2, 3)).tolist(), 'scores', scores.tolist(), outputs['iou_scores'].tolist(), flush=True)
            max_error, min_iou = max(max_error, error), min(min_iou, overlap)
            best = int(np.argmax(scores[0, 1:])) + 1 if i == 0 else 0
            prior = torch.from_numpy(masks[:, best:best + 1].copy())
        result = dict(id=row['id'], decoder_max_abs=max_error, decoder_min_mask_iou=min_iou)
        report.append(result)
        print(json.dumps(result), flush=True)
(ROOT / 'e2e/out/cut-reference.json').write_text(json.dumps(report, indent=2) + '\n')
