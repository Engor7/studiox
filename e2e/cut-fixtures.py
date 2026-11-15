"""Настоящие кадры и ручная разметка DAVIS; забирает только нужные файлы из официального ZIP."""
import io
import json
import os
from pathlib import Path
import ssl
import urllib.request
import zipfile

ROOT = Path(__file__).parent / 'fixtures' / 'cut'
URL = 'https://data.vision.ee.ethz.ch/csergi/share/davis/DAVIS-2017-trainval-480p.zip'
CTX = ssl.create_default_context(cafile='/etc/ssl/cert.pem')


class RemoteZip(io.RawIOBase):
    def __init__(self, url=URL):
        self.url = url
        with urllib.request.urlopen(urllib.request.Request(self.url, method='HEAD'), context=CTX) as r:
            self.size = int(r.headers['Content-Length'])
        self.pos = 0

    def seekable(self):
        return True

    def seek(self, offset, whence=os.SEEK_SET):
        self.pos = offset + (self.pos if whence == os.SEEK_CUR else self.size if whence == os.SEEK_END else 0)
        return self.pos

    def tell(self):
        return self.pos

    def read(self, size=-1):
        size = min(self.size - self.pos, size if size >= 0 else self.size)
        if size <= 0:
            return b''
        req = urllib.request.Request(self.url, headers={'Range': f'bytes={self.pos}-{self.pos + size - 1}'})
        with urllib.request.urlopen(req, context=CTX) as r:
            if r.status != 206:
                raise RuntimeError('Сервер не поддерживает Range')
            data = r.read()
        self.pos += len(data)
        return data


if __name__ == '__main__':
    ROOT.mkdir(parents=True, exist_ok=True)
    entries = []
    with zipfile.ZipFile(RemoteZip()) as archive:
        for seq, label, obj in [('car-shadow', 'машина', 1), ('car-roundabout', 'машина', 1),
                                ('dance-twirl', 'человек', 1), ('camel', 'животное', 1),
                                ('bmx-trees', 'человек на велосипеде', 2)]:
            for frame in [0, 1, 2]:
                stem = f'{seq}-{frame:05d}'
                for folder, suffix in [('JPEGImages', 'jpg'), ('Annotations', 'png')]:
                    dest = ROOT / f'{stem}.{suffix}'
                    if not dest.exists():
                        dest.write_bytes(archive.read(f'DAVIS/{folder}/480p/{seq}/{frame:05d}.{suffix}'))
                entries.append(dict(id=stem, image=f'{stem}.jpg', mask=f'{stem}.png', object=obj, label=label))
                print(stem, flush=True)
    (ROOT / 'manifest.json').write_text(json.dumps(entries, ensure_ascii=False, indent=2) + '\n')
    (ROOT / 'README.md').write_text('''# Кадры для C1–C3

    Оригинальные кадры и ручная разметка DAVIS 2017, первые три кадра пяти последовательностей.
    Источник: https://davischallenge.org/davis2017/code.html
    Архив: https://data.vision.ee.ethz.ch/csergi/share/davis/DAVIS-2017-trainval-480p.zip
    Лицензия DAVIS: CC BY-NC 4.0 (https://davischallenge.org/, поле license в JSON-LD).
    PNG — оригинальная палитровая разметка: индекс объекта указан в manifest.json.
    Воспроизведение: python3 e2e/cut-fixtures.py. Файлы вне git.

    Это часть набора: отдельные фотографии дома, дерева, бутылки и закрытого человека ещё не добавлены.
    ''')
