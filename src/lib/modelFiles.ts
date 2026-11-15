/// Файлы нейросетей. Сами файлы лежат в папке программы `public/models/` (вне git, копию хранит
/// пользователь), здесь — что где лежит, откуда ставится (ревизия закреплена), размер и SHA-256.
/// Читают воркер (только путь и размер), dev-сервер и `pnpm models`: ставят только эти адреса в эти пути.
export type ModelPack = 'sam2.1-small' | 'sam2.1-tiny' | 'ben2' | 'birefnet-lite' | 'modnet' | 'sam2.1-select' | 'cut-objects' | 'cut-refine'

export interface ModelFile {
  /** путь внутри `public/models/` */
  path: string
  url: string
  size: number
  sha256: string
}

export interface ModelPackDef {
  name: string
  purpose: string
  license: string
  /** страница модели на закреплённой ревизии */
  source: string
  files: ModelFile[]
}

const hf = (repo: string, rev: string) => ({
  source: `https://huggingface.co/${repo}/tree/${rev}`,
  file: (path: string, from: string, size: number, sha256: string): ModelFile => ({ path, url: `https://huggingface.co/${repo}/resolve/${rev}/${from}`, size, sha256 }),
})

const selection = hf('Geo-IA/evo-sam2.1-onnx', 'b3234dc2bf3cfd9475755d20a5dd11308c56e6ae')
const detector = hf('onnx-community/yolov10n', 'b706cad689f375e5081007e6cdc169be6df5d1c5')
const scene = hf('Xenova/segformer-b0-finetuned-ade-512-512', 'd3e5499fa8701ff0453ca940a8dfeae39b2f1504')
const samSmall = hf('diffusionstudio/sam2.1-small-video-onnx-fp16', '927ecec6e6ae2727d0af7720eefdb07f2efe4689')
const samTiny = hf('diffusionstudio/sam2.1-tiny-video-onnx-fp16', '66673b5db39371b7dd7847f4d3bc0d4f4179b79e')
const ben2 = hf('onnx-community/BEN2-ONNX', 'c552aa82688edce09f0ac9d2e31ad53d9d629010')
// Экспорт с переписанным графом (Split-деревья, GatherND→Gather), чтобы 1024 работал на WebGPU. Веса не изменены.
const birefnet = hf('jiabins0303/birefnet-lite-1024-webgpu', '1ad01cef0f4101a285c5a3e0bd7f15597d93403f')
const modnet = hf('Xenova/modnet', 'fa2fa546052fba4c08921230a26cc69a333fca12')

export const MODEL_PACKS: Record<ModelPack, ModelPackDef> = {
  'cut-refine': {
    name: 'Уточнение объекта',
    purpose: 'Исправление маски кликами с сохранением подтверждённых частей',
    license: 'MIT (Samsung Electronics, 2021)',
    source: 'https://github.com/supervisely-ecosystem/ritm-interactive-segmentation/tree/15f772053c09c797bfa70756ed121aa536f147fa',
    files: [{ path: 'cut-refine/checkpoint.pth', url: 'https://github.com/supervisely-ecosystem/ritm-interactive-segmentation/releases/download/v0.1/coco_lvis_h18s_itermask.pth', size: 17310610, sha256: '9eab3ce5c4cbf1d9f99aded7c8de49c2e17b11f8a268428a7d924a98684bf16b' }],
  },
  'cut-objects': {
    name: 'Целые объекты',
    purpose: 'Рамки отдельных предметов, людей, зданий и деревьев для выбора наведением',
    license: 'AGPL-3.0 (YOLOv10) / NVIDIA Source Code License, non-commercial (SegFormer)',
    source: detector.source,
    files: [
      detector.file('cut-objects/detector_fp16.onnx', 'onnx/model_fp16.onnx', 4739018, '21d7921d1f2359a87d38cff7e9c970daa50618e892cc779376d25cc9a4a4e924'),
      scene.file('cut-objects/scene_fp16.onnx', 'onnx/model_fp16.onnx', 7939696, 'c6ee378a26bb782f960161ab2d99885db168334ec2ab3429ac36afdcc0f2b038'),
    ],
  },
  'sam2.1-select': {
    name: 'SAM 2.1 · выбор объекта',
    purpose: 'Подсветка наведением, варианты маски и уточнение с прошлым результатом',
    license: 'Apache-2.0',
    source: selection.source,
    files: [
      selection.file('sam2.1-select/vision_encoder_fp16.onnx', 'sam2.1_hiera_small/vision_encoder_fp16.onnx', 81596539, '3609044469d71210402e3dd5846574e3ade8262dd5aa28a6d56f324e2ca1f123'),
      selection.file('sam2.1-select/prompt_encoder_mask_decoder_fp16.onnx', 'sam2.1_hiera_small/prompt_encoder_mask_decoder_fp16.onnx', 8755200, '3f317abb535d74642596ccce91e85226191cd5067fb69b3b9eb569bee46c143f'),
    ],
  },
  'sam2.1-small': {
    name: 'SAM 2.1 Small',
    purpose: 'Выбор объекта кликом и его отслеживание по видео («Точно»)',
    license: 'Apache-2.0',
    source: samSmall.source,
    files: [
      samSmall.file('sam2.1-small/constants.json', 'constants.json', 9820, '09397f7251c159b64a2d581cc3ea0dbb3cf720c2e60777cb14e244405ed1c305'),
      samSmall.file('sam2.1-small/vision_encoder.onnx', 'onnx/vision_encoder.onnx', 83679474, 'fb570036f5afac59ef20848958b075c84da746e333efd863104d94604652efc4'),
      samSmall.file('sam2.1-small/mask_decoder.onnx', 'onnx/mask_decoder.onnx', 8910345, '999b3b47bf2e924d522ed6cc011fa2c9b651754cc07895eb0da16a28a5ce7c4d'),
      samSmall.file('sam2.1-small/memory_encoder.onnx', 'onnx/memory_encoder.onnx', 2807884, 'f36324e383dbf21fcd549169aedf698db00c307fd9a49538c0e5f0aa168e4f99'),
      samSmall.file('sam2.1-small/memory_attention.onnx', 'onnx/memory_attention.onnx', 16175204, '6666be8ca502b5c16e9a113d3d3934996d32f27e93bee5e66a8317fcceec9985'),
      samSmall.file('sam2.1-small/pointer_tpos.onnx', 'onnx/pointer_tpos.onnx', 34228, 'f9c1b36e0aa9dc6b7c05b02a8fdaa17cc671d967ffcacc14fcd3177e65ec25e9'),
    ],
  },
  'sam2.1-tiny': {
    name: 'SAM 2.1 Tiny',
    purpose: 'То же, быстрее и грубее («Быстро»)',
    license: 'Apache-2.0',
    source: samTiny.source,
    files: [
      samTiny.file('sam2.1-tiny/constants.json', 'constants.json', 9781, '67583810f4b80b762285377a5cc1066bbe19cdf8ef7fc87ff6aa78fc79830ef2'),
      samTiny.file('sam2.1-tiny/vision_encoder.onnx', 'onnx/vision_encoder.onnx', 58385353, '24e9ccf5994be5c8dd93ebe771a4cc4f8bb122d0524555ac3ba4e7141710b133'),
      samTiny.file('sam2.1-tiny/mask_decoder.onnx', 'onnx/mask_decoder.onnx', 8898805, '6bc158b0d028777ca2e25203ece0f27429c436de39a5c7fe301b3858d6059789'),
      samTiny.file('sam2.1-tiny/memory_encoder.onnx', 'onnx/memory_encoder.onnx', 2807753, '8b2bb6810444cee684ef938b7464c5645653f236014f5497c3db3654818cc7ce'),
      samTiny.file('sam2.1-tiny/memory_attention.onnx', 'onnx/memory_attention.onnx', 13029470, '67c4e4da01bc7f501b88294bb19a8200362915ece04e9d7e367a437658f342c9'),
      samTiny.file('sam2.1-tiny/pointer_tpos.onnx', 'onnx/pointer_tpos.onnx', 34228, '3ab5bfce40ed01208301b2d8f596b9c9f7f493dcd7e09ef01ec22e5be3694bd7'),
    ],
  },
  ben2: {
    name: 'BEN2',
    purpose: '«Главный объект» и детали краёв (волосы)',
    license: 'MIT',
    source: ben2.source,
    files: [ben2.file('ben2/model_fp16.onnx', 'onnx/model_fp16.onnx', 219121675, 'dfdc25f421f32a0d1268e0f2ff2153d340e8f1d52d3dd16f5dc33c1ce85cedf1')],
  },
  'birefnet-lite': {
    name: 'BiRefNet Lite',
    purpose: '«Главный объект» и края: самый плотный контур предметов',
    license: 'MIT',
    source: birefnet.source,
    files: [birefnet.file('birefnet-lite/model_fp16.onnx', 'onnx/model_fp16.onnx', 114834127, '4059896039dfccb0f15b9080ff06d11d90e499449bb045e797055eb8901cf5f4')],
  },
  modnet: {
    name: 'MODNet',
    purpose: '«Главный объект» для людей, быстрый черновик',
    license: 'Apache-2.0',
    source: modnet.source,
    files: [modnet.file('modnet/model.onnx', 'onnx/model.onnx', 25888640, '07c308cf0fc7e6e8b2065a12ed7fc07e1de8febb7dc7839d7b7f15dd66584df9')],
  },
}

export const MODEL_PACK_ORDER = Object.keys(MODEL_PACKS) as ModelPack[]

export const packBytes = (pack: ModelPack) => MODEL_PACKS[pack].files.reduce((a, f) => a + f.size, 0)

/** Размер для подписи: «219 МБ» — десятичные мегабайты, как у Hugging Face и Finder. */
export const packMB = (pack: ModelPack) => Math.round(packBytes(pack) / 1e6)

export function modelFile(pack: ModelPack, name: string) {
  const f = MODEL_PACKS[pack].files.find((x) => x.path === `${pack}/${name}`)
  if (!f) throw new Error(`Нет файла ${name} в списке модели ${pack}`)
  return f
}
