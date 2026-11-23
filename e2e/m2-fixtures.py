"""M2: речь для монтажа по тексту — «ээ», «эм», «мм», «ну» внутри фразы и дубль фразы из шести слов.

Синтез macOS `say` (Milena) по слову, как words-* в s1-fixtures.py: пауза после каждого слова задана, границы слов известны.
Обычные слова — почти слитно (40–60 мс), паразиты — с паузами вокруг, «ну» — внутри фразы без пауз.
Пишет e2e/fixtures/speech/rough-ru.wav, rough-ru.mp4 (картинка test.mp4) и rough-ru.json с границами слов.

Запуск: uv run --with numpy --with soundfile python e2e/m2-fixtures.py
"""
import json
import subprocess
import tempfile
from pathlib import Path

import numpy as np
import soundfile as sf

SR = 16000
ROOT = Path(__file__).parent / 'fixtures' / 'speech'
VOICE = 'Milena'
# (слово, пауза после, мс, вид): filler — паразит, retake — первый раз дубля, link — связка внутри фразы
TEXT = [
    ('Привет,', 60), ('друзья.', 500),
    ('Сегодня', 320, None), ('ээ', 360, 'filler'), ('я', 50), ('расскажу,', 140), ('как', 50), ('снять', 50), ('красивый', 50), ('ролик', 420),
    ('эм', 320, 'filler'), ('на', 50), ('обычный', 50), ('телефон.', 550),
    ('Мы', 50, 'retake'), ('поедем', 50, 'retake'), ('к', 50, 'retake'), ('старому', 50, 'retake'), ('маяку', 50, 'retake'), ('на', 450, 'retake'),
    ('Мы', 50), ('поедем', 50), ('к', 50), ('старому', 50), ('маяку', 50), ('на', 50), ('рассвете.', 550),
    ('Это', 40), ('ну', 40, 'link'), ('очень', 45), ('красивое', 50), ('место.', 600),
    ('Ээ', 380, 'filler'), ('свет', 50), ('там', 50), ('мягкий', 50), ('и', 50), ('тёплый.', 550),
    ('Оператор', 50), ('поставил', 50), ('камеру', 420), ('мм', 380, 'filler'), ('прямо', 50), ('на', 50), ('берегу.', 400),
]


def decode(path):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', str(path), '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'],
                         check=True, capture_output=True).stdout
    return np.frombuffer(raw, np.float32).copy()


def rms(x):
    return float(np.sqrt(np.mean(x.astype(np.float64) ** 2)) + 1e-12)


def trim(x):
    """Граница слова — первый и последний отрезок 5 мс громче −40 дБ от самого громкого (как в s1-fixtures.py)."""
    hop = int(0.005 * SR)
    e = np.array([rms(x[i:i + hop]) for i in range(0, x.size - hop, hop)])
    on = np.nonzero(e > e.max() * 10 ** (-40 / 20))[0]
    return x[on[0] * hop:(on[-1] + 1) * hop]


def main():
    parts, words, t = [np.zeros(int(0.4 * SR), np.float32)], [], 0.4
    rng = np.random.default_rng(5)
    with tempfile.TemporaryDirectory() as tmp:
        for i, item in enumerate(TEXT):
            w, pause = item[0], item[1]
            kind = item[2] if len(item) > 2 else None
            aiff = Path(tmp) / f'{i}.aiff'
            subprocess.run(['say', '-v', VOICE, '-o', str(aiff), w.strip('.,')], check=True)
            x = trim(decode(aiff))
            words.append({'text': w, 't0': round(t, 4), 't1': round(t + x.size / SR, 4), 'kind': kind})
            parts.append(x)
            t += x.size / SR
            n = int(round(pause / 1000 * SR))
            # Тихий шум комнаты, а не цифровой ноль: как у настоящей записи
            parts.append((rng.standard_normal(n) * 0.0015).astype(np.float32))
            t += n / SR
    x = np.concatenate(parts)
    x = x + (rng.standard_normal(x.size) * 0.0015).astype(np.float32) * (np.abs(x) < 1e-9)
    sf.write(ROOT / 'rough-ru.wav', x / max(1.0, float(np.max(np.abs(x))) / 0.98), SR, subtype='PCM_16')
    pic = Path(__file__).parent / 'fixtures' / 'test.mp4'
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-stream_loop', '-1', '-i', str(pic), '-i', str(ROOT / 'rough-ru.wav'), '-map', '0:v', '-map', '1:a',
                    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-r', '30', '-c:a', 'aac', '-b:a', '160k', '-shortest', str(ROOT / 'rough-ru.mp4')], check=True)
    meta = {'file': 'rough-ru.wav', 'voice': VOICE, 'duration': x.size / SR, 'words': words}
    (ROOT / 'rough-ru.json').write_text(json.dumps(meta, ensure_ascii=False, indent=1))
    print(json.dumps({'duration': meta['duration'], 'words': len(words)}, ensure_ascii=False))


main()
