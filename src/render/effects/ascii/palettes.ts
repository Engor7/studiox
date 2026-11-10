/// Четыре опорных цвета палитры, от тёмного к светлому. В цепочке — sRGB.
export const PALETTES = [
  { label: 'Фиолетовая', colors: ['4A40AD', '8A81F2', 'D0BCF7', 'F4F1FD'] },
  { label: 'Консоль', colors: ['0F7A35', '2BD95B', '9DFFB8', 'E2FFEB'] },
  { label: 'Янтарь', colors: ['8A4300', 'FF9F1A', 'FFD27A', 'FFF1D2'] },
  { label: 'Ледник', colors: ['1E4FD8', '38B6FF', 'A8E6FF', 'F0FBFF'] },
  { label: 'Закат', colors: ['5B1A8F', 'E0457B', 'FFB347', 'FFF3C4'] },
  { label: 'Неон', colors: ['7B2CFF', 'FF2A6D', '05D9E8', 'D1F7FF'] },
  { label: 'Серая', colors: ['5A5A66', '9A9AA8', 'D6D6DE', 'FFFFFF'] },
]
export const rgb = (hex: string) => [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
export const BACKGROUNDS = ['0D0D12', '000000', 'F2EFE8']
