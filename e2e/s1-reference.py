"""S1: предварительный замер кандидатов на процессоре (onnx-asr, те же веса ONNX, что пойдут в браузер).

Текст от точности весов почти не зависит, поэтому WER и ошибку времени слов здесь можно сравнить быстро;
скорость и устойчивость на Metal меряются только в Chrome (e2e/s1-benchmark.mjs).
Запуск: uv run --with onnx-asr --with onnxruntime --with soundfile --with jiwer --with huggingface_hub python e2e/s1-reference.py <модель> [ru|en]
модель: parakeet | gigaam; --align — уточнить начала слов выравниванием CTC по wav2vec2 (английский); --timing — только время слов
"""
import difflib
import json
import re
import sys
import time
from pathlib import Path

import jiwer
import numpy as np
import onnx_asr
import soundfile as sf

ROOT = Path(__file__).parent / 'fixtures' / 'speech'
MODELS = {'parakeet': ('nemo-parakeet-tdt-0.6b-v3', ('ru', 'en')), 'gigaam': ('gigaam-v3-e2e-rnnt', ('ru',))}


def norm(text):
    text = text.lower().replace('ё', 'е')
    return ' '.join(re.sub(r"[^\w\s']|_", ' ', text).split())


def words_of(res, offset=0.0):
    """Токены со временем → слова: слово начинается с токена с пробелом (▁) в начале."""
    out = []
    for tok, t in zip(res.tokens, res.timestamps):
        if tok.startswith(('▁', ' ')) or not out:
            out.append({'text': tok.lstrip('▁ '), 't0': t + offset})
        else:
            out[-1]['text'] += tok
    return [w for w in out if norm(w['text'])]


class Aligner:
    """Выравнивание по CTC: текст уже известен, ищем самый вероятный путь его букв по кадрам 20 мс."""

    def __init__(self):
        from huggingface_hub import hf_hub_download
        import onnxruntime as ort
        repo = 'Xenova/wav2vec2-base-960h'
        self.sess = ort.InferenceSession(hf_hub_download(repo, 'onnx/model.onnx'), providers=['CPUExecutionProvider'])
        self.vocab = json.loads(Path(hf_hub_download(repo, 'vocab.json')).read_text())

    def refine(self, x, words):
        v = (x - x.mean()) / np.sqrt(x.var() + 1e-7)
        logits = self.sess.run(None, {'input_values': v[None].astype(np.float32)})[0][0]
        lp = logits - np.log(np.exp(logits - logits.max(-1, keepdims=True)).sum(-1, keepdims=True)) - logits.max(-1, keepdims=True)
        chars, owner = [], []
        for i, w in enumerate(words):
            letters = [c for c in w['text'].upper() if c in self.vocab and c != '|']
            if not letters:
                continue
            if chars:
                chars.append(self.vocab['|']); owner.append(-1)
            for c in letters:
                chars.append(self.vocab[c]); owner.append(i)
        T, N = lp.shape[0], len(chars)
        blank = self.vocab['<pad>']
        tr = np.full((T + 1, N + 1), -np.inf)
        tr[0, 0] = 0
        tr[1:, 0] = np.cumsum(lp[:, blank])
        for t in range(T):
            tr[t + 1, 1:] = np.maximum(tr[t, 1:] + lp[t, blank], tr[t, :-1] + lp[t, chars])
        j, starts = N, {}
        for t in range(T, 0, -1):
            stay = tr[t - 1, j] + lp[t - 1, blank]
            change = tr[t - 1, j - 1] + lp[t - 1, chars[j - 1]] if j > 0 else -np.inf
            if j > 0 and change > stay:
                if owner[j - 1] >= 0:
                    starts[owner[j - 1]] = t - 1
                j -= 1
            if j == 0:
                break
        return [{**w, 't0': starts[i] * 0.02} if i in starts else w for i, w in enumerate(words)]


def onsets(x, words, hop=160):
    """CTC ставит букву на пик, позже начала звука: после тихого места начало слова — там, где громкость поднялась над тишиной."""
    e = 10 * np.log10(np.array([np.mean(x[i:i + hop] ** 2) for i in range(0, x.size - hop, hop)]) + 1e-10)
    out = []
    for w in words:
        f = int(round(w['t0'] * 100))
        lo = max(0, f - 15)
        if f - lo < 3 or f >= e.size:
            out.append(w); continue
        floor = e[lo:f].min()
        peak = e[f:f + 20].max()
        if peak - floor < 20:
            out.append(w); continue
        k = f
        while k > lo and e[k - 1] > floor + 6:
            k -= 1
        out.append({**w, 't0': k / 100})
    return out


def start_errors(pred, truth):
    """Ошибка начала у совпавших по тексту слов, мс со знаком (плюс — позже эталона), и доля совпавших."""
    a, b = [norm(w['text']) for w in pred], [norm(w['text']) for w in truth]
    errs = []
    for blk in difflib.SequenceMatcher(None, a, b, autojunk=False).get_matching_blocks():
        errs += [(pred[blk.a + k]['t0'] - truth[blk.b + k]['t0']) * 1000 for k in range(blk.size)]
    return np.array(errs), len(errs) / len(truth)


def main():
    name, langs = MODELS[sys.argv[1]]
    langs = [a for a in sys.argv[2:] if not a.startswith('--')] or langs
    meta = json.loads((ROOT / 'speech.json').read_text())
    base = onnx_asr.load_model(name, providers=['CPUExecutionProvider'])
    model = base.with_timestamps()
    align = Aligner() if '--align' in sys.argv else None
    vad = onnx_asr.load_vad('silero', providers=['CPUExecutionProvider'])
    report = {'model': name + (' + wav2vec2' if '--align' in sys.argv else '')}
    for lang in langs:
        m = meta[lang]
        r = {}
        for fx in ('words', 'tight'):
            x, _ = sf.read(ROOT / m[fx]['file'], dtype='float32')
            pred = words_of(model.recognize(x, sample_rate=16000))
            if align and lang == 'en':
                pred = align.refine(x, pred)
            for mode, words in (('raw', pred), ('onset', onsets(x, pred))):
                e, cover = start_errors(words, m[fx]['words'])
                r[f'{fx}_{mode}'] = {'median': round(float(np.median(abs(e))), 1), 'p95': round(float(np.percentile(abs(e), 95)), 1), 'bias': round(float(np.median(e)), 1), 'matched': round(cover, 3)}
        if '--timing' in sys.argv:
            report[lang] = r
            continue
        for key in ('file', 'music'):
            refs, hyps, secs, audio = [], [], 0.0, 0.0
            for item in m['fleurs']:
                if key not in item:
                    continue
                x, _ = sf.read(ROOT / item[key], dtype='float32')
                t = time.perf_counter()
                hyps.append(norm(model.recognize(x, sample_rate=16000).text))
                secs += time.perf_counter() - t
                audio += x.size / 16000
                refs.append(norm(item['text']))
            r['wer' if key == 'file' else 'wer_music'] = round(100 * jiwer.wer(refs, hyps), 2)
            print(lang, key, r, file=sys.stderr, flush=True)
            r['rtf' if key == 'file' else 'rtf_music'] = round(secs / audio, 3)
        for key in ('file', 'music'):
            x, _ = sf.read(ROOT / m['long'][key], dtype='float32')
            words, text = [], []
            for seg in base.with_vad(vad).with_timestamps().recognize(x, sample_rate=16000):
                words += words_of(seg, seg.start)
                text.append(seg.text)
            inside = [w for w in words for g in m['long']['gaps'] if g['t0'] + 0.15 < w['t0'] < g['t1'] - 0.15]
            r['long' if key == 'file' else 'long_music'] = {'words': len(words), 'in_gaps': [w['text'] for w in inside], 'text': ' '.join(text)[:400]}
        report[lang] = r
        print(json.dumps(r, ensure_ascii=False), file=sys.stderr)
    print(json.dumps(report, ensure_ascii=False, indent=1))


main()
