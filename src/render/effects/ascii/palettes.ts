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

/// Цвет пластика до фаски и света: тёмные кирпичики сохраняют рисунок выступа.
export const BRICKS = [
  '101820', '39434A', '737B80', 'B3B8BA', 'F4F4EF', '8A1728', 'D82732', 'F15A4A',
  'A9431E', 'F47C20', 'FFB347', 'F2C500', 'FFE36A', '174C38', '248543', '68AC4F',
  'B0CC68', '087E8B', '37B9C5', '91D9E8', '174A85', '2464CB', '6597D1', 'C0D5E7',
  '48346F', '8756AF', 'C3A1D3', 'C83B85', 'EE91B2', '58392B', '98704A', 'D8BE94',
]
