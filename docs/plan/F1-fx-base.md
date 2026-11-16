# F1. Основа: разделы эффектов, ход по длине слоя, кнопка «Фон»

**Кому:** средняя · **Зависит от:** — · **Рецепты:** Р1, Р6, Р7

Три маленькие вещи, на которые опираются все этапы блоков D и C. Новых эффектов здесь нет.

## Что получит пользователь

- В меню «Добавить эффект» новые разделы: Свет, Фон, Переход, Частицы. Пока в них пусто, они не показываются.
- На таймлайне рядом с «Фигурой» кнопка «Фон» с выпадающим списком фонов. Появится, когда будет первый фон (этап C1).

## Решения

- Фон — не новый тип слоя. Это прямоугольник во весь кадр в самом низу стопки с эффектом раздела «Фон».
- Переходу не нужно ставить ключи: эффект с `clipProgress` сам знает, какая доля длины клипа прошла.

## Где

- `src/render/effects/types.ts`: `EFFECT_CATEGORIES`, `EffectDef`.
- `src/render/FrameRenderer.ts`: метод `fxSteps`, строка `if (def.layerTime) values.t = …`.
- `src/lib/background.ts` — новый.
- `src/components/timeline/Toolbar.tsx`: блок `data-shape-tools`, образец меню — кнопка света с `ContextMenu`.
- `src/main.tsx`: функция `installDebug`.

## Что сделать

1. `EFFECT_CATEGORIES = ['Размытие', 'Цвет', 'Стилизация', 'Свет', 'Фон', 'Переход', 'Частицы']`. Меню эффектов (`effectMenu` в `components/timeline/menus.tsx`) строится из него само и пустые разделы уже пропускает.
2. В `EffectDef` поле `clipProgress?: true` с комментарием: «в значения кадра идёт `cp` — ход по длине клипа: 0 на первом кадре, 1 на последнем». В `fxSteps` рядом с `layerTime` считать по номерам кадров, чтобы края были точными:
   ```ts
   if (def.clipProgress) {
     const n = Math.floor((time - c.start) * fps + 1e-6), frames = Math.max(1, Math.round(c.duration * fps))
     values.cp = frames > 1 ? Math.min(1, Math.max(0, n / (frames - 1))) : 1
   }
   ```
3. `lib/background.ts`:
   - `backgroundTypes()` — описания эффектов с `category === 'Фон'` из `EFFECTS`.
   - `addBackground(type: string): string | null` — одним шагом отмены (`batchHistory`): фигура `newShapeClip` с `size: [project.width, project.height, 0]`, `radius: 0`, `fill: [0.05, 0.06, 0.09, 1]`, `strokeWidth: 0`, имя «Фон», `start: 0`, длительность — длина ролика (`projectDuration(clips)`), но не меньше 5 с; `addClip`; строка — в самый низ стопки: `moveClipTo(id, 0)` (0 — самая нижняя); затем `addEffect(id, type)` из `lib/effects.ts`. Возвращает id слоя.
4. Кнопка: в `Toolbar.tsx` после блока `data-shape-tools` — `AddBtn` с `data-add-background`, значок `Grid3x3` из `lucide-react`, подсказка «Фон — слой во весь кадр с узором: сетка, точки, рельеф». Клик открывает `ContextMenu` со списком `backgroundTypes()` (подпись — `name` эффекта, клик — `addBackground(type)`). Если список пуст, кнопку не рисовать.
5. В `installDebug` отдельной строкой: `void import('./lib/background').then((m) => Object.assign(window, { __background: m }))`.

## Быстрая проверка `e2e/v3-f1.mjs`

Проверочные эффекты добавляются прямо в реестр страницы: `window.__fx.EFFECTS.push({ type, name, category, params: [...], render })`.

1. Проверочный эффект `t_cp` с `clipProgress: true`, раздел «Переход», `render` заливает слой серым уровня `v.cp`. Фигура длиной 2 с при 30 к/с: в кадре 0 центр равен 0, в кадре 59 — 255, в кадре 30 — 130 ± 3 (30/59).
2. Проверочный эффект `t_bg` раздела «Фон» (красит слой в красный). `window.__background.backgroundTypes()` содержит его.
3. `window.__background.addBackground('t_bg')`: появился один слой-фигура, его размер равен размеру проекта, он в самом низу (нарисовать сверху второй слой-фигуру 200×200 другого цвета до вызова и убедиться, что её центр виден в кадре).
4. Одна отмена (`h.undo()`) убирает фон целиком: слоёв столько же, сколько до вызова.
5. Кнопка `[data-add-background]` видна на странице, клик открывает меню с названием проверочного фона.

**Старые проверки:** `v2-04-effects`, `v2-fx-reveal` (правка касается `fxSteps`, по нему идут все эффекты).

## Не делать

- Самих фонов и переходов: они в своих этапах.
- Отдельного типа слоя «Фон», новых полей клипа.
