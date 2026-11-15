"""Генератор архитектуры RITM без обученных весов; не нужен для запуска приложения.

Нужны torch, onnx, onnxconverter-common и зависимости закреплённого RITM.
python scripts/export-cut-refine.py --source /path/to/ritm --checkpoint checkpoint.pth
Источник: commit 15f772053c09c797bfa70756ed121aa536f147fa, MIT (Samsung, 2021).
"""
import argparse
import base64
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import zipfile
import zlib

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--source', type=Path, required=True)
parser.add_argument('--checkpoint', type=Path, required=True)
parser.add_argument('--output', type=Path, default=Path('src/workers/ritmGraph.ts'))
parser.add_argument('--fp32', type=Path, help='Использовать уже экспортированный FP32-граф')
args = parser.parse_args()
revision = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=args.source, text=True).strip()
if revision != '15f772053c09c797bfa70756ed121aa536f147fa':
    raise SystemExit('Нужен закреплённый commit RITM')
if hashlib.sha256(args.checkpoint.read_bytes()).hexdigest() != '9eab3ce5c4cbf1d9f99aded7c8de49c2e17b11f8a268428a7d924a98684bf16b':
    raise SystemExit('Неверный SHA-256 checkpoint')

import numpy as np
import onnx
from onnx import numpy_helper
from onnxconverter_common import float16
import torch
import torch.nn.functional as F

sys.path.insert(0, str(args.source.resolve()))
from isegm.model.is_hrnet_model import HRNetModel


class Export(torch.nn.Module):
    def __init__(self, model):
        super().__init__()
        self.base = model

    def forward(self, image, guidance):
        result = self.base.backbone_forward(image, self.base.maps_transform(guidance))
        return F.interpolate(result['instances'], size=image.shape[2:], mode='bilinear', align_corners=True)


with tempfile.TemporaryDirectory(prefix='studiox-ritm-export-') as tmp:
    fp32 = args.fp32 or Path(tmp) / 'ritm.onnx'
    if not args.fp32:
        checkpoint = torch.load(args.checkpoint, map_location='cpu', weights_only=True)
        params = {k: v['value'] for k, v in checkpoint['config']['params'].items()
                  if v['specified'] and v['type'] == 'builtin'}
        model = HRNetModel(**params).eval()
        model.load_state_dict(checkpoint['state_dict'])
        torch.set_num_threads(2)
        with torch.inference_mode():
            torch.onnx.export(
                Export(model).eval(), (torch.zeros(1, 3, 384, 512), torch.zeros(1, 3, 384, 512)), str(fp32),
                input_names=['image', 'guidance'], output_names=['logits'], opset_version=17,
                dynamo=False, do_constant_folding=False,
                dynamic_axes={name: {2: 'height', 3: 'width'} for name in ['image', 'guidance', 'logits']})
    original = onnx.load(fp32)
    with zipfile.ZipFile(args.checkpoint) as archive:
        storage = {name: archive.read(name) for name in archive.namelist() if '/data/' in name}
    by_hash = {hashlib.sha256(data).digest(): name for name, data in storage.items()}
    mapped = {}
    for tensor in original.graph.initializer:
        raw = numpy_helper.to_array(tensor).tobytes()
        name = by_hash.get(hashlib.sha256(raw).digest())
        if name is None:
            raise RuntimeError(f'Нет исходного ZIP-хранилища: {tensor.name}')
        mapped[tensor.name] = name
    # Без списка исключённых операций: Resize получает FP16, вход/выход остаются FP32.
    graph = float16.convert_float_to_float16(original, keep_io_types=True, op_block_list=[])
    weights = []
    for i, tensor in enumerate(graph.graph.initializer):
        raw = numpy_helper.to_array(tensor).tobytes()
        path = f'weights/{i}'
        name = mapped[tensor.name]
        transform = 'half' if tensor.data_type == onnx.TensorProto.FLOAT16 else 'raw'
        if transform == 'half':
            source = np.frombuffer(storage[name], dtype='<f4').copy()
            nonzero = source != 0
            source[nonzero] = np.sign(source[nonzero]) * np.clip(np.abs(source[nonzero]), 1e-7, 1e4)
            expected = source.astype('<f2').tobytes()
        else:
            expected = storage[name]
        if raw != expected:
            raise RuntimeError(f'Параметр нельзя восстановить из checkpoint: {tensor.name}')
        weights.append(dict(path=path, storage=name, transform=transform, size=len(raw)))
        for field in ['raw_data', 'float_data', 'int32_data', 'int64_data', 'double_data', 'uint64_data']:
            tensor.ClearField(field)
        tensor.data_location = onnx.TensorProto.EXTERNAL
        del tensor.external_data[:]
        for key, value in [('location', path), ('length', str(len(raw)))]:
            item = tensor.external_data.add()
            item.key, item.value = key, value
    packed = base64.b64encode(zlib.compress(graph.SerializeToString(), 9)).decode()
    license_text = (Path(__file__).resolve().parent.parent / 'src/workers/ritm-LICENSE.txt').read_text()
    header = f'/*!\n{license_text}\n*/\n'
    header += '/// Граф RITM HRNet18s без обученных весов. Генератор: scripts/export-cut-refine.py.\n'
    args.output.write_text(header + f'export const RITM_GRAPH = {json.dumps(packed)}\n'
                           + 'export const RITM_WEIGHTS = [\n'
                           + ',\n'.join('  ' + json.dumps(w) for w in weights) + '\n] as const\n')
    print(f'{len(weights)} параметров; граф без обученных весов: {len(packed)} знаков base64')
