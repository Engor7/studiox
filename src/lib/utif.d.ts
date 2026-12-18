/// У декодера TIFF из состава three нет своих типов: здесь только то, чем пользуется tiff.worker.ts.
declare module 'three/examples/jsm/libs/utif.module.js' {
  /** Картинка внутри файла: теги TIFF — поля t<номер>, после decodeImage — размер и отсчёты. */
  export type TiffImage = { width: number; height: number; data: Uint8Array } & { [tag: `t${number}`]: ArrayLike<number> | undefined }
  const UTIF: {
    decode(file: ArrayBuffer): TiffImage[]
    decodeImage(file: ArrayBuffer, image: TiffImage): void
    toRGBA8(image: TiffImage): Uint8Array
  }
  export default UTIF
}
