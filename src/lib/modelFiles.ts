/// Файлы нейросетей. Сами файлы лежат в папке программы `public/models/` (вне git, копию хранит
/// пользователь), здесь — что где лежит, откуда ставится (ревизия закреплена), размер и SHA-256.
/// Читают воркер (только путь и размер), dev-сервер и `pnpm models`: ставят только эти адреса в эти пути.
export type ModelPack = 'sam2.1-small' | 'sam2.1-tiny' | 'ben2' | 'birefnet-lite' | 'modnet' | 'sam2.1-select' | 'cut-objects' | 'cut-refine' | 'speech-ru' | 'speech-en' | 'speech-align' | 'speech-vad' | 'depth'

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
const gigaam = hf('istupakov/gigaam-v3-onnx', '322c3b29492673eb7d0b434bfa9dfb8653e34d02')
const parakeet = hf('ysdede/parakeet-tdt-0.6b-v3-onnx', 'e5356bf6e24bdb7a269536b0e9e7869bc034b893')
const wav2vec2 = hf('Xenova/wav2vec2-base-960h', 'a19f851b3d42865797e410752b4c570c871e4825')
const silero = hf('onnx-community/silero-vad', 'e71cae966052b992a7eca6b17738916ce0eca4ec')
const depth = hf('onnx-community/depth-anything-v2-small', '4472b7362082ad9968fee890ca0f1e5aca36b93d')

export const MODEL_PACKS: Record<ModelPack, ModelPackDef> = {
  'speech-ru': {
    name: 'GigaAM v3',
    purpose: 'Субтитры: русская речь в текст со знаками и временем слов',
    license: 'MIT (SberDevices)',
    source: gigaam.source,
    files: [
      gigaam.file('speech-ru/encoder.onnx', 'v3_e2e_rnnt_encoder.onnx', 885084534, 'cd60b3764a832e8560ae6d3ad0b10adc1a42ffae412b9476f25620aae4f4a508'),
      gigaam.file('speech-ru/decoder.onnx', 'v3_e2e_rnnt_decoder.onnx', 4599910, '7b0a16d67fd2cb37061decc93c69e364a9ab27afee3c57495d55b1c974cf7231'),
      gigaam.file('speech-ru/joint.onnx', 'v3_e2e_rnnt_joint.onnx', 2712896, '602ff7017a93311aad34df1437c8d7f49911353c13d6eae7a6ee7b041339465c'),
      gigaam.file('speech-ru/vocab.txt', 'v3_e2e_rnnt_vocab.txt', 13354, '39abae20e692998290c574e606f11a9edef2902a1995463fcff63d1490cf22b7'),
    ],
  },
  'speech-en': {
    name: 'Parakeet TDT v3',
    purpose: 'Субтитры: английская речь в текст со знаками и временем слов',
    license: 'CC BY 4.0 (NVIDIA)',
    source: parakeet.source,
    files: [
      parakeet.file('speech-en/encoder.onnx', 'encoder-model.fp16.onnx', 1238960452, 'a2bdeeb99cb7e5548818e823127b33854dd0c26f5d0c8da91effdd895ea0e717'),
      parakeet.file('speech-en/decoder_joint.onnx', 'decoder_joint-model.fp16.onnx', 36266140, 'b33a73b7c1d71b9d5a0911f5cb478be3dcbf79f53355c531ab1cd1dcd68ad8ef'),
      parakeet.file('speech-en/vocab.txt', 'vocab.txt', 102132, 'ba8e4007c65f4bb4358ffe2ecc13d9ccc7a10351151065242b5c3a943e685742'),
    ],
  },
  'speech-align': {
    name: 'wav2vec2',
    purpose: 'Субтитры: точное время английских слов',
    license: 'Apache-2.0 (Meta)',
    source: wav2vec2.source,
    files: [
      wav2vec2.file('speech-align/model_fp16.onnx', 'onnx/model_fp16.onnx', 189192204, '378348ee38b739cc77e77e3fb8502f0f40ed53da0dbf7401b24c25c8fafe03de'),
      wav2vec2.file('speech-align/vocab.json', 'vocab.json', 358, '4178db26b3c7570f6a47f14ac6a1c7b32950b8c2800fb097287e53776934f1c5'),
    ],
  },
  'speech-vad': {
    name: 'Silero VAD',
    purpose: 'Субтитры: где в звуке речь, а где тишина и музыка',
    license: 'MIT',
    source: silero.source,
    files: [silero.file('speech-vad/model.onnx', 'onnx/model.onnx', 2243022, 'a4a068cd6cf1ea8355b84327595838ca748ec29a25bc91fc82e6c299ccdc5808')],
  },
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
  depth: {
    name: 'Depth Anything V2 Small',
    purpose: 'Глубина видео и фото: размытие, туман, свет и переходы по глубине',
    license: 'Apache-2.0',
    source: depth.source,
    files: [depth.file('depth/model_fp16.onnx', 'onnx/model_fp16.onnx', 49642442, '2df6223f206b5164e21f664ace61dabeb9bb6a49b8b5a3e00510b4807d0f5b04')],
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
