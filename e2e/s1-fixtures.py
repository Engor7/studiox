"""S1: речь для замера распознавания. Всё в e2e/fixtures/speech/ (вне git), источники и лицензии — в README.md там же.

- FLEURS ru_ru и en_us, test (CC BY 4.0): первые 40 фраз с эталонным текстом.
- Те же первые 20 фраз под музыкой на −12 дБ к речи.
- Длинная речь LibriVox (общественное достояние) около 90 с: три куска, между ними 2 с тишины и 3 с одной музыки.
  Та же запись целиком под музыкой на −12 дБ.
- Озвучка по словам (say, Milena и Samantha): каждое слово отдельно, паузы 80–400 мс, границы слов известны точно.
  Та же фраза почти слитно, паузы 0–40 мс: у начала слова нет тишины, как в связной речи.
- Видео со звуком для проверки окна: картинка e2e/fixtures/test.mp4 по кругу, звук — озвучка по словам и начало длинной речи.

Запуск: uv run --with pyarrow --with numpy --with soundfile python e2e/s1-fixtures.py [папка с parquet FLEURS]
--words — пересобрать только озвучку по словам, остальное взять из готового speech.json.
"""
import io
import json
import subprocess
import sys
import tempfile
import urllib.request
from pathlib import Path

import numpy as np
import pyarrow.parquet as pq
import soundfile as sf

SR = 16000
ROOT = Path(__file__).parent / 'fixtures' / 'speech'
FLEURS = 'https://huggingface.co/api/datasets/google/fleurs/parquet/{lang}/test/0.parquet'
LIBRIVOX = {
    'ru': ('https://archive.org/download/belkintales_1406_librivox/belkintales_00_pushkin_64kb.mp3', 'Пушкин, «Повести Белкина», предисловие; LibriVox belkintales_1406'),
    'en': ('https://archive.org/download/giftofmagi/gift_of_the_magi_henry_blb_64kb.mp3', 'O. Henry, «The Gift of the Magi»; LibriVox giftofmagi'),
}
MUSIC = ('https://upload.wikimedia.org/wikipedia/commons/8/84/Ghost_Dance_%28MacLeod%2C_Kevin%29_%28ISRC_USUAN1100573%29.oga',
         'Kevin MacLeod, «Ghost Dance», CC BY 3.0, Wikimedia Commons')
TTS = {
    'ru': ('Milena', 'Сегодня утром мы поехали к морю, чтобы снять короткий ролик о старом маяке. Ветер был сильный, волны разбивались '
                     'о камни, а чайки кружили прямо над нашими головами. Оператор поставил камеру на берегу и долго ждал хорошего света.'),
    'en': ('Samantha', 'This morning we drove to the coast to film a short video about an old lighthouse. The wind was strong, the waves '
                       'crashed against the rocks, and seagulls circled right above our heads. The camera stayed on the beach.'),
}
UA = {'User-Agent': 'studiox-fixtures/1.0'}


def fetch(url, dest):
    if not dest.exists():
        with urllib.request.urlopen(urllib.request.Request(url, headers=UA)) as r:
            dest.write_bytes(r.read())
    return dest


def decode(path):
    """Любой звук → моно 16 кГц float32 через ffmpeg."""
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', str(path), '-ac', '1', '-ar', str(SR), '-f', 'f32le', '-'],
                         check=True, capture_output=True).stdout
    return np.frombuffer(raw, np.float32).copy()


def rms(x):
    return float(np.sqrt(np.mean(x.astype(np.float64) ** 2)) + 1e-12)


def under_music(speech, music, offset, db=-12.0):
    m = np.resize(music[offset:], speech.size)
    return (speech + m * (rms(speech) / rms(m)) * 10 ** (db / 20)).astype(np.float32)


def write(name, x):
    peak = float(np.max(np.abs(x)))
    sf.write(ROOT / name, x / max(1.0, peak / 0.98), SR, subtype='PCM_16')


def fleurs(lang, src_dir, music):
    path = Path(src_dir) / f'{lang}.parquet' if src_dir else None
    if not path or not path.exists():
        path = fetch(FLEURS.format(lang=lang), Path(tempfile.gettempdir()) / f'fleurs-{lang}.parquet')
    table = pq.read_table(path, columns=['id', 'audio', 'raw_transcription', 'transcription'])
    seen, items = set(), []
    for row in table.to_pylist():
        if row['id'] in seen:
            continue
        seen.add(row['id'])
        audio, sr = sf.read(io.BytesIO(row['audio']['bytes']), dtype='float32')
        assert sr == SR and audio.ndim == 1, (sr, audio.shape)
        name = f'fleurs-{lang}-{len(items):02d}.wav'
        write(name, audio)
        item = {'file': name, 'text': row['raw_transcription'], 'norm': row['transcription'], 'duration': audio.size / SR}
        if len(items) < 20:
            item['music'] = f'fleurs-{lang}-{len(items):02d}-music.wav'
            write(item['music'], under_music(audio, music, (len(items) * 7919 * SR // 10) % (music.size - SR)))
        items.append(item)
        if len(items) == 40:
            break
    return items


def quiet_point(x, t):
    """Самое тихое место ±3 с от t: там стык кусков не режет слово."""
    win = int(0.15 * SR)
    lo, hi = int((t - 3) * SR), int((t + 3) * SR)
    best = min(range(lo, hi - win, win // 3), key=lambda i: rms(x[i:i + win]))
    return best + win // 2


def long_speech(lang, music):
    url, title = LIBRIVOX[lang]
    src = decode(fetch(url, Path(tempfile.gettempdir()) / f'librivox-{lang}.mp3'))
    cuts = [quiet_point(src, t) for t in (25, 55, 85, 115)]
    parts, gaps, t = [], [], 0.0
    chunks = [src[cuts[0]:cuts[1]], src[cuts[1]:cuts[2]], src[cuts[2]:cuts[3]]]
    speech_rms = rms(np.concatenate(chunks))
    music_level = speech_rms / rms(music) * 10 ** (-12 / 20)
    for i, chunk in enumerate(chunks):
        parts.append(chunk)
        t += chunk.size / SR
        if i == 0:
            gap = np.zeros(2 * SR, np.float32)
            gaps.append({'t0': t, 't1': t + 2.0, 'kind': 'тишина'})
        elif i == 1:
            gap = (music[SR * 30:SR * 33] * music_level * 4).astype(np.float32)
            gaps.append({'t0': t, 't1': t + 3.0, 'kind': 'музыка без речи'})
        else:
            break
        parts.append(gap)
        t += gap.size / SR
    x = np.concatenate(parts)
    write(f'long-{lang}.wav', x)
    write(f'long-{lang}-music.wav', under_music(x, music, SR * 5))
    return {'file': f'long-{lang}.wav', 'music': f'long-{lang}-music.wav', 'duration': x.size / SR, 'gaps': gaps,
            'source': title, 'from': cuts[0] / SR, 'to': cuts[3] / SR}


def trim(x):
    """Граница слова — первый и последний отрезок 5 мс громче −40 дБ от самого громкого: так её видит и ухо."""
    hop = int(0.005 * SR)
    e = np.array([rms(x[i:i + hop]) for i in range(0, x.size - hop, hop)])
    on = np.nonzero(e > e.max() * 10 ** (-40 / 20))[0]
    return x[on[0] * hop:(on[-1] + 1) * hop]


def tts(lang, pauses=(80, 401), name='words'):
    voice, text = TTS[lang]
    words = text.split()
    rng = np.random.default_rng(7 if lang == 'ru' else 11)
    parts, out, t = [np.zeros(int(0.3 * SR), np.float32)], [], 0.3
    with tempfile.TemporaryDirectory() as tmp:
        for i, w in enumerate(words):
            spoken = w.strip('.,')
            aiff = Path(tmp) / f'{i}.aiff'
            subprocess.run(['say', '-v', voice, '-o', str(aiff), spoken], check=True)
            x = trim(decode(aiff))
            out.append({'text': w, 't0': round(t, 4), 't1': round(t + x.size / SR, 4)})
            parts.append(x)
            t += x.size / SR
            pause = int(rng.integers(*pauses)) / 1000 + (0.25 if w.endswith('.') and pauses[0] else 0)
            parts.append(np.zeros(int(round(pause * SR)), np.float32))
            t += int(round(pause * SR)) / SR
    x = np.concatenate(parts)
    write(f'{name}-{lang}.wav', x)
    return {'file': f'{name}-{lang}.wav', 'voice': voice, 'text': text, 'words': out, 'duration': x.size / SR}


def videos():
    """MP4 (H.264 + AAC), как обычный ролик пользователя: звук идёт через декодер браузера, а не из WAV."""
    pic = Path(__file__).parent / 'fixtures' / 'test.mp4'
    for name, wav, dur in (('words-ru.mp4', 'words-ru.wav', None), ('words-en.mp4', 'words-en.wav', None), ('long-ru.mp4', 'long-ru.wav', 36)):
        cut = ['-t', str(dur)] if dur else ['-shortest']
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-stream_loop', '-1', '-i', str(pic), '-i', str(ROOT / wav), '-map', '0:v', '-map', '1:a',
                        '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-r', '30', '-c:a', 'aac', '-b:a', '160k', *cut, str(ROOT / name)], check=True)


def main():
    ROOT.mkdir(parents=True, exist_ok=True)
    args = [a for a in sys.argv[1:] if not a.startswith('--')]
    if '--words' in sys.argv:
        meta = json.loads((ROOT / 'speech.json').read_text())
    else:
        music = decode(fetch(MUSIC[0], Path(tempfile.gettempdir()) / 'music.oga'))
        meta = {'sampleRate': SR}
        for lang in ('ru', 'en'):
            meta[lang] = {'fleurs': fleurs(f'{lang}_ru' if lang == 'ru' else 'en_us', args[0] if args else None, music), 'long': long_speech(lang, music)}
    for lang in ('ru', 'en'):
        meta[lang]['words'] = tts(lang)
        meta[lang]['tight'] = tts(lang, (0, 41), 'tight')
    videos()
    (ROOT / 'speech.json').write_text(json.dumps(meta, ensure_ascii=False, indent=1))
    (ROOT / 'README.md').write_text('\n'.join([
        '# Речь для замера S1', '', 'Собрано `e2e/s1-fixtures.py`. Моно, 16 кГц, PCM 16.', '',
        '- `fleurs-*`: Google FLEURS, test, ru_ru и en_us, первые 40 фраз — CC BY 4.0 (https://huggingface.co/datasets/google/fleurs).',
        f'- `long-ru*`: {LIBRIVOX["ru"][1]} — общественное достояние ({LIBRIVOX["ru"][0]}).',
        f'- `long-en*`: {LIBRIVOX["en"][1]} — общественное достояние ({LIBRIVOX["en"][0]}).',
        f'- `*-music*`: под музыкой на −12 дБ к речи: {MUSIC[1]} ({MUSIC[0]}).',
        '- `words-*`: синтез macOS `say` (Milena, Samantha), по слову, паузы 80–400 мс; `tight-*` — то же, паузы 0–40 мс; границы слов в `speech.json`.',
        '',
    ]))
    print(json.dumps({k: v for k, v in meta.items() if k != 'sampleRate'}, ensure_ascii=False)[:600])


main()
