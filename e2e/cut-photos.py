"""Фотографии C1: независимая разметка Open Images и контуры дома/дерева по исходным фото."""
import io
import json
import runpy
import urllib.request
import zipfile
from pathlib import Path
from PIL import Image, ImageDraw
import numpy as np

base = runpy.run_path(str(Path(__file__).with_name('cut-fixtures.py')))
root, ctx = base['ROOT'], base['CTX']
photos = [
    ('car', 'машина', '05f402ab3e6835bd', '05f402ab3e6835bd_m0k4j_c218a845.png'),
    ('bottle', 'бутылка', '02deba0102b5ce2a', '02deba0102b5ce2a_m04dr76w_9e2af628.png'),
    ('person', 'человек в лодке', '06a750ab18d6c617', '06a750ab18d6c617_m01g317_a492746d.png'),
    ('woman', 'человек целиком', '0dce9e80f546efc6', '0dce9e80f546efc6_m03bt1vf_78a5b6fd.png'),
]
with zipfile.ZipFile(base['RemoteZip']('https://storage.googleapis.com/openimages/v5/validation-masks/validation-masks-0.zip')) as archive:
    for name, label, image_id, mask in photos:
        dest = root / f'photo-{name}.jpg'
        if not dest.exists():
            dest.write_bytes(urllib.request.urlopen(f'https://s3.amazonaws.com/open-images-dataset/validation/{image_id}.jpg', context=ctx).read())
        (root / f'photo-{name}-gt.png').write_bytes(archive.read(mask))

for name, photo in [('house', 'photo-1564013799919-ab600027ffc6'), ('tree', 'photo-1502082553048-f009c37129b9')]:
    dest = root / f'photo-{name}.jpg'
    if not dest.exists():
        dest.write_bytes(urllib.request.urlopen(f'https://images.unsplash.com/{photo}?w=1280&q=95', context=ctx).read())

# Координаты сняты с фотографий 1280×853 до запуска сегментатора; не подгоняются к его маске.
house = Image.new('L', (1280, 853))
ImageDraw.Draw(house).polygon([(270,319),(504,270),(546,238),(640,267),(675,298),(802,277),(822,344),(804,360),(844,391),(1027,379),(1041,385),(1025,414),(1017,551),(1099,557),(1099,608),(742,608),(742,592),(686,598),(684,582),(584,575),(583,605),(570,608),(569,475),(559,475),(559,605),(544,603),(542,480),(337,489),(337,588),(323,591),(320,487),(312,487),(310,353)], fill=255)
house.save(root / 'photo-house-gt.png')

tree = Image.new('L', (1280, 853))
draw = ImageDraw.Draw(tree)
draw.polygon([(66,444),(68,391),(91,359),(82,318),(91,272),(164,248),(190,211),(237,212),(268,166),(315,153),(337,120),(381,111),(402,62),(445,49),(475,57),(493,42),(537,48),(562,67),(594,50),(626,67),(651,57),(676,76),(704,51),(754,60),(787,94),(830,106),(858,140),(890,182),(926,198),(952,223),(991,238),(1009,264),(1058,268),(1085,304),(1104,352),(1073,385),(1131,438),(1153,450),(1153,480),(1174,519),(1202,541),(1212,581),(1197,605),(1217,630),(1193,644),(1171,637),(1153,688),(1125,701),(1114,759),(1089,753),(1069,727),(1038,729),(1010,707),(995,679),(950,652),(900,621),(871,609),(863,578),(816,566),(803,532),(756,533),(742,498),(709,485),(709,533),(740,765),(670,769),(667,620),(659,546),(645,513),(582,530),(564,570),(514,570),(503,599),(460,595),(434,610),(416,589),(379,605),(353,589),(310,606),(284,592),(251,604),(246,581),(278,565),(306,535),(340,538),(363,503),(398,505),(433,467),(477,473),(506,432),(467,423),(444,440),(407,417),(369,439),(327,425),(300,451),(276,436),(245,451),(223,430),(198,446),(169,432),(140,460),(111,448),(92,467),(76,464)], fill=255)
rgb = np.asarray(Image.open(root / 'photo-tree.jpg').convert('RGB')).astype(float)
red, green, blue = rgb[:,:,0], rgb[:,:,1], rgb[:,:,2]
# Внутри вручную обведённого дерева удаляются просветы голубого неба; правило фиксировано по цвету фото.
sky = (blue > red * 1.04) & (blue > green * .97) & (blue > 95)
arr = np.asarray(tree).copy()
arr[sky] = 0
Image.fromarray(arr).save(root / 'photo-tree-gt.png')

ade_repo = 'https://huggingface.co/datasets/hf-internal-testing/fixtures_ade20k/resolve/850d349e5038f291284e7999fcacbedc0922534b'
for ext in ['jpg', 'png']:
    dest = root / f'ADE_val_00000001.{ext}'
    if not dest.exists():
        dest.write_bytes(urllib.request.urlopen(f'{ade_repo}/ADE_val_00000001.{ext}', context=ctx).read())
ade = np.asarray(Image.open(root / 'ADE_val_00000001.png'))
for label in [2, 5]:
    Image.fromarray(((ade == label) * 255).astype('uint8')).save(root / f'ade1-{label}.png')

manifest = json.loads((root / 'manifest.json').read_text())
manifest = [r for r in manifest if not r['id'].startswith('photo-')]
for name, label in [(r[0], r[1]) for r in photos] + [('house', 'дом'), ('tree', 'дерево')]:
    manifest.append(dict(id=f'photo-{name}-00000', image=f'photo-{name}.jpg', mask=f'photo-{name}-gt.png', object=1, binary=True, label=label))
for name, label, number in [('house', 'дом · ADE20K', 2), ('tree', 'деревья · ADE20K', 5)]:
    manifest.append(dict(id=f'photo-ade-{name}-00000', image='ADE_val_00000001.jpg', mask=f'ade1-{number}.png', object=1, binary=True, label=label))
(root / 'manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')
readme = root / 'README.md'
readme.write_text(readme.read_text().split('\n## Фотографии')[0])
with readme.open('a') as f:
    f.write('''
## Фотографии

car/bottle/person/woman: Open Images V5 validation, исходные JPEG CVDF и оригинальные бинарные instance masks.
Подбор сделан по геометрии bbox до замера, не по качеству модели: первый по ImageID экземпляр класса с площадью рамки 10–65% кадра и отступом от краёв 2%.
Разметка — независимый опубликованный набор, полученный интерактивной разметкой людьми; это не маски SAM/BEN2.
Источник/формат/лицензии: https://storage.googleapis.com/openimages/web/download_v5.html
Аннотации CC BY 4.0, фотографии CC BY 2.0 по условиям Open Images (источник каждой — ImageID в cut-photos.py).

house: https://images.unsplash.com/photo-1564013799919-ab600027ffc6?w=1280&q=95
tree: https://images.unsplash.com/photo-1502082553048-f009c37129b9?w=1280&q=95
Лицензия этих двух фотографий: Unsplash License, https://unsplash.com/license (файлы не распространяются в git).
Внешний контур дома и дерева задан координатами по просмотренным исходникам до запуска модели.
Внутри дерева просветы неба исключены фиксированным цветовым правилом. Разметка грубее DAVIS: ограничение учитывать при интерпретации IoU, не менять её по выходу сети.
Дополнительно: ADE20K ADE_val_00000001.jpg с оригинальной ручной пиксельной разметкой MIT, классы 2 (дом) и 5 (деревья слева).
Источник: https://groups.csail.mit.edu/vision/datasets/ADE20K/
Фиксированное зеркало: hf-internal-testing/fixtures_ade20k, ревизия 850d349e5038f291284e7999fcacbedc0922534b. Условия ADE20K — на сайте источника, изображения вне git.
Классы извлекаются из исходной PNG без участия SAM. Одна фотография используется для двух целей, поэтому всего 7 разных фото, 8 экземпляров.
Воспроизведение фотографий и разметки: python3 e2e/cut-photos.py (Pillow и NumPy нужны только для подготовки фикстур).
''')
print('Фотографии и независимая разметка: 7 фотографий, 8 объектов', flush=True)
