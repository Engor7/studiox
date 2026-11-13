/// Адреса осей не зависят от реестра: ими пользуется и низкоуровневое чтение свойств.
export const axisPath = (path: string, axis: number) => `${path}@${'xyz'[axis]}`
export function axisOf(path: string) {
  const m = /^(.*)@([xyz])$/.exec(path)
  return m ? { path: m[1], axis: 'xyz'.indexOf(m[2]) } : null
}
export const parentPath = (path: string) => axisOf(path)?.path ?? path
