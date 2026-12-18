/// Иконки панелей и строк свойств — Tabler Icons (Paweł Kuna, MIT), рисунки как на icones.js.org (просьба 2026-12-06).
/// Обводка, цвет — currentColor; свойства как у lucide: size, strokeWidth, className, style. fill — для залитого ключа.
import type { CSSProperties } from 'react'

type Props = { size?: number; strokeWidth?: number; className?: string; style?: CSSProperties; fill?: string }

function icon(d: string) {
  return function TablerIcon({ size = 16, strokeWidth = 2, className, style, fill = 'none' }: Props) {
    return <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" className={className} style={style}>
      <path d={d} fill={fill} stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  }
}

export const TbMorph = icon('M3 6a3 3 0 1 0 6 0a3 3 0 0 0-6 0m18 5V8a2 2 0 0 0-2-2h-6l3 3m0-6l-3 3M3 13v3a2 2 0 0 0 2 2h6l-3-3m0 6l3-3m4 0a3 3 0 1 0 6 0a3 3 0 0 0-6 0')

/** alarm — секундомер анимации свойства (выбрал пользователь 2026-12-08) */
export const TbStopwatch = icon('M5 13a7 7 0 1 0 14 0a7 7 0 1 0-14 0M12 10v3h2M7 4L4.25 6M17 4l2.75 2')
/** keyframe */
export const TbKeyframe = icon('M13.225 18.412A1.6 1.6 0 0 1 12 19c-.468 0-.914-.214-1.225-.588l-4.361-5.248a1.844 1.844 0 0 1 0-2.328l4.361-5.248A1.6 1.6 0 0 1 12 5c.468 0 .914.214 1.225.588l4.361 5.248a1.844 1.844 0 0 1 0 2.328z')
/** chevron-left */
export const TbChevronLeft = icon('m15 6l-6 6l6 6')
/** chevron-right */
export const TbChevronRight = icon('m9 6l6 6l-6 6')
/** chevron-down */
export const TbChevronDown = icon('m6 9l6 6l6-6')
/** player-track-next — скорость клипа */
export const TbSpeed = icon('M3 5v14l8-7zM14 5v14l8-7z')
/** link */
export const TbLink = icon('m9 15l6-6m-4-3l.463-.536a5 5 0 0 1 7.071 7.072L18 13m-5 5l-.397.534a5.07 5.07 0 0 1-7.127 0a4.97 4.97 0 0 1 0-7.071L6 11')
/** unlink */
export const TbUnlink = icon('M17 22v-2M11 6l.463-.536a5 5 0 0 1 7.071 7.072L18 13m-5 5l-.397.534a5.07 5.07 0 0 1-7.127 0a4.97 4.97 0 0 1 0-7.071L6 11m14 6h2M2 7h2m3-5v2')
/** paperclip */
export const TbPaperclip = icon('m15 7l-6.5 6.5a1.5 1.5 0 0 0 3 3L18 10a3 3 0 0 0-6-6l-6.5 6.5a4.5 4.5 0 0 0 9 9L21 13')
/** wave-sine */
export const TbWave = icon('M21 12h-2c-.894 0-1.662-.857-1.761-2c-.296-3.45-.749-6-2.749-6s-2.5 3.582-2.5 8s-.5 8-2.5 8s-2.452-2.547-2.749-6c-.1-1.147-.867-2-1.763-2h-2')
/** align-left */
export const TbAlignLeft = icon('M4 6h16M4 12h10M4 18h14')
/** align-center */
export const TbAlignCenter = icon('M4 6h16M8 12h8M6 18h12')
/** align-right */
export const TbAlignRight = icon('M4 6h16m-10 6h10M6 18h14')
/** italic */
export const TbItalic = icon('M11 5h6M7 19h6m1-14l-4 14')
/** layout-align-left */
export const TbLayoutAlignLeft = icon('M4 4v16m4-9a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2z')
/** layout-align-center */
export const TbLayoutAlignCenter = icon('M12 4v5m0 6v5m-6-9a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2z')
/** layout-align-right */
export const TbLayoutAlignRight = icon('M20 4v16M4 11a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z')
/** layout-align-top */
export const TbLayoutAlignTop = icon('M4 4h16M9 10a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2a2 2 0 0 1-2-2z')
/** layout-align-middle */
export const TbLayoutAlignMiddle = icon('M4 12h5m6 0h5M9 8a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2a2 2 0 0 1-2-2z')
/** layout-align-bottom */
export const TbLayoutAlignBottom = icon('M4 20h16M9 6a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2a2 2 0 0 1-2-2z')
/** layout-distribute-vertical */
export const TbDistributeX = icon('M4 4v16M20 4v16M9 8a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2a2 2 0 0 1-2-2z')
/** layout-distribute-horizontal */
export const TbDistributeY = icon('M4 4h16M4 20h16M6 11a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2z')
/** layout-columns */
export const TbLayoutColumns = icon('M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zm8-2v16')
/** layout-rows */
export const TbLayoutRows = icon('M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zm0 6h16')
/** layout-grid */
export const TbLayoutGrid = icon('M4 5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1zm10 0a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1zM4 15a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1zm10 0a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1z')
/** folder-plus */
export const TbFolderPlus = icon('M12 19H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h4l3 3h7a2 2 0 0 1 2 2v3.5M16 19h6m-3-3v6')
/** folder-minus */
export const TbFolderMinus = icon('M12 19H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h4l3 3h7a2 2 0 0 1 2 2v6m-5 4h6')
/** folder-open */
export const TbFolderOpen = icon('m5 19l2.757-7.351A1 1 0 0 1 8.693 11H21a1 1 0 0 1 .986 1.164l-.996 5.211A2 2 0 0 1 19.026 19za2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h4l3 3h7a2 2 0 0 1 2 2v2')
/** carousel-horizontal */
export const TbCarousel = icon('M7 6a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1zm15 11h-1a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1h1M2 17h1a1 1 0 0 0 1-1V8a1 1 0 0 0-1-1H2')
/** stack-2 */
export const TbStack = icon('M12 4L4 8l8 4l8-4zm-8 8l8 4l8-4M4 16l8 4l8-4')
/** arrows-minimize */
export const TbArrowsMinimize = icon('M5 9h4V5M3 3l6 6m-4 6h4v4m-6 2l6-6m10-6h-4V5m0 4l6-6m-2 12h-4v4m0-4l6 6')
/** arrows-maximize */
export const TbArrowsMaximize = icon('M16 4h4v4m-6 2l6-6M8 20H4v-4m0 4l6-6m6 6h4v-4m-6-2l6 6M8 4H4v4m0-4l6 6')
/** arrows-left-right */
export const TbArrowsLeftRight = icon('M21 17H3m3-7L3 7l3-3M3 7h18m-3 13l3-3l-3-3')
/** cube */
export const TbCube = icon('M21 16.008V7.99a1.98 1.98 0 0 0-1-1.717l-7-4.008a2.02 2.02 0 0 0-2 0L4 6.273c-.619.355-1 1.01-1 1.718v8.018c0 .709.381 1.363 1 1.717l7 4.008a2.02 2.02 0 0 0 2 0l7-4.008c.619-.355 1-1.01 1-1.718M12 22V12m0 0l8.73-5.04m-17.46 0L12 12')
/** transform-corners */
export const TbTransform = icon('M3 4a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1zm0 14a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1zM17 4a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1h-2a1 1 0 0 1-1-1zm0 14a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1h-2a1 1 0 0 1-1-1zM11 5h2m-8 6v2m14-2v2m-8 6h2')
/** focus-centered */
export const TbFocusCentered = icon('M11 12a1 1 0 1 0 2 0a1 1 0 1 0-2 0M4 8V6a2 2 0 0 1 2-2h2M4 16v2a2 2 0 0 0 2 2h2m8-16h2a2 2 0 0 1 2 2v2m-4 12h2a2 2 0 0 0 2-2v-2')
/** brush */
export const TbBrush = icon('M3 21v-4a4 4 0 1 1 4 4z M21 3A16 16 0 0 0 8.2 13.2M21 3a16 16 0 0 1-10.2 12.8 M10.6 9a9 9 0 0 1 4.4 4.4')
/** vector-bezier */
export const TbVectorBezier = icon('M3 15a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1zm14 0a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1h-2a1 1 0 0 1-1-1zm-7-8a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1h-2a1 1 0 0 1-1-1zm0 1.5A6 6 0 0 0 5 14m9-5.5a6 6 0 0 1 5 5.5m-9-6H4m16 0h-6M2 8a1 1 0 1 0 2 0a1 1 0 1 0-2 0m18 0a1 1 0 1 0 2 0a1 1 0 1 0-2 0')
/** vector-spline */
export const TbVectorSpline = icon('M17 4a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1h-2a1 1 0 0 1-1-1zM3 18a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1zM17 5C10.373 5 5 10.373 5 17')
/** scribble */
export const TbScribble = icon('M3 15c2 3 4 4 7 4s7-3 7-7s-3-7-6-7s-5 1.5-5 4s2 5 6 5s8.408-2.453 10-5')
/** scan */
export const TbScan = icon('M5 12h14M3 7V5a2 2 0 0 1 2-2h2M3 17v2a2 2 0 0 0 2 2h2M17 3h2a2 2 0 0 1 2 2v2m-4 14h2a2 2 0 0 0 2-2v-2')
/** scan-eye */
export const TbScanEye = icon('M7 12q5-7 10 0M7 12q5 7 10 0m-5 0h-.01M3 7V5a2 2 0 0 1 2-2h2M3 17v2a2 2 0 0 0 2 2h2M17 3h2a2 2 0 0 1 2 2v2m-4 14h2a2 2 0 0 0 2-2v-2')
/** current-location */
export const TbCurrentLocation = icon('M9 12a3 3 0 1 0 6 0a3 3 0 1 0-6 0 M4 12a8 8 0 1 0 16 0a8 8 0 1 0-16 0m8-10v2m0 16v2m8-10h2M2 12h2')
/** eye */
export const TbEye = icon('M10 12a2 2 0 1 0 4 0a2 2 0 0 0-4 0 M21 12q-3.6 6-9 6t-9-6q3.6-6 9-6t9 6')
/** eye-off */
export const TbEyeOff = icon('M10.585 10.587a2 2 0 0 0 2.829 2.828 M16.681 16.673A8.7 8.7 0 0 1 12 18q-5.4 0-9-6q1.908-3.18 4.32-4.674m2.86-1.146A9 9 0 0 1 12 6q5.4 0 9 6q-1 1.665-2.138 2.87M3 3l18 18')
/** trash */
export const TbTrash = icon('M4 7h16m-10 4v6m4-6v6M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2l1-12M9 7V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3')
/** grip-vertical */
export const TbGripVertical = icon('M8 5a1 1 0 1 0 2 0a1 1 0 1 0-2 0m0 7a1 1 0 1 0 2 0a1 1 0 1 0-2 0m0 7a1 1 0 1 0 2 0a1 1 0 1 0-2 0m6-14a1 1 0 1 0 2 0a1 1 0 1 0-2 0m0 7a1 1 0 1 0 2 0a1 1 0 1 0-2 0m0 7a1 1 0 1 0 2 0a1 1 0 1 0-2 0')
/** arrow-back-up */
export const TbArrowBackUp = icon('m9 14l-4-4l4-4 M5 10h11a4 4 0 1 1 0 8h-1')
/** refresh */
export const TbRefresh = icon('M20 11A8.1 8.1 0 0 0 4.5 9M4 5v4h4m-4 4a8.1 8.1 0 0 0 15.5 2m.5 4v-4h-4')
/** x */
export const TbX = icon('M18 6L6 18M6 6l12 12')
/** plus */
export const TbPlus = icon('M12 5v14m-7-7h14')
/** minus */
export const TbMinus = icon('M5 12h14')
/** check */
export const TbCheck = icon('m5 12l5 5L20 7')
/** search */
export const TbSearch = icon('M3 10a7 7 0 1 0 14 0a7 7 0 1 0-14 0m18 11l-6-6')
/** sparkles */
export const TbSparkles = icon('M16 18a2 2 0 0 1 2 2a2 2 0 0 1 2-2a2 2 0 0 1-2-2a2 2 0 0 1-2 2m0-12a2 2 0 0 1 2 2a2 2 0 0 1 2-2a2 2 0 0 1-2-2a2 2 0 0 1-2 2M9 18a6 6 0 0 1 6-6a6 6 0 0 1-6-6a6 6 0 0 1-6 6a6 6 0 0 1 6 6')
/** square */
export const TbSquare = icon('M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z')
/** Пунктирная рамка технического просмотра */
export const TbSquareDashed = icon('M4 6a2 2 0 0 1 2-2m3 0h1.5m3 0H15m3 0a2 2 0 0 1 2 2m0 3v1.5m0 3V15m0 3a2 2 0 0 1-2 2m-3 0h-1.5m-3 0H9m-3 0a2 2 0 0 1-2-2m0-3v-1.5m0-3V9m0-3')
/** square-half */
export const TbSquareHalf = icon('M12 4v16M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zm9 8l7.5-7.5M12 18l8-8m-5 10l5-5m-8-7l4-4')
/** circle-dot */
export const TbCircleDot = icon('M11 12a1 1 0 1 0 2 0a1 1 0 1 0-2 0 M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0')
/** chart-pie */
export const TbChartPie = icon('M10 3.2A9 9 0 1 0 20.8 14a1 1 0 0 0-1-1H13a2 2 0 0 1-2-2V4a.9.9 0 0 0-1-.8 M15 3.5A9 9 0 0 1 20.5 9H16a1 1 0 0 1-1-1z')
/** player-play */
export const TbPlayerPlay = icon('M7 4v16l13-8z')
/** player-stop */
export const TbPlayerStop = icon('M5 7a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2z')
/** color-picker */
export const TbColorPicker = icon('m11 7l6 6M4 16L15.7 4.3a1 1 0 0 1 1.4 0l2.6 2.6a1 1 0 0 1 0 1.4L8 20H4z')
/** gauge */
export const TbGauge = icon('M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0 M11 12a1 1 0 1 0 2 0a1 1 0 1 0-2 0m2.41-1.41L16 8m-9 4a5 5 0 0 1 5-5')
/** loader-2 */
export const TbLoader = icon('M12 3a9 9 0 1 0 9 9')
/** microphone */
export const TbMicrophone = icon('M9 5a3 3 0 0 1 3-3a3 3 0 0 1 3 3v5a3 3 0 0 1-3 3a3 3 0 0 1-3-3z M5 10a7 7 0 0 0 14 0M8 21h8m-4-4v4')
/** badge-cc */
export const TbBadgeCc = icon('M3 7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z M10 10.5a1.5 1.5 0 0 0-3 0v3a1.5 1.5 0 0 0 3 0m7-3a1.5 1.5 0 0 0-3 0v3a1.5 1.5 0 0 0 3 0')
/** scissors */
export const TbScissors = icon('M3 7a3 3 0 1 0 6 0a3 3 0 1 0-6 0m0 10a3 3 0 1 0 6 0a3 3 0 1 0-6 0m5.6-8.4L19 19M8.6 15.4L19 5')
/** cursor-text */
export const TbCursorText = icon('M10 12h4M9 4a3 3 0 0 1 3 3v10a3 3 0 0 1-3 3m6-16a3 3 0 0 0-3 3v10a3 3 0 0 0 3 3')
/** volume */
export const TbVolume = icon('M15 8a5 5 0 0 1 0 8m2.7-11a9 9 0 0 1 0 14M6 15H4a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1h2l3.5-4.5A.8.8 0 0 1 11 5v14a.8.8 0 0 1-1.5.5z')
/** volume-off */
export const TbVolumeOff = icon('M6 15H4a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1h2l3.5-4.5A.8.8 0 0 1 11 5v14a.8.8 0 0 1-1.5.5zm10-5l4 4m0-4l-4 4')
/** fold */
export const TbFold = icon('M12 3v6l3-3M9 6l3 3m0 12v-6l3 3m-6 0l3-3m-8-3h1m4 0h1m4 0h1m4 0h1')
/** selector */
export const TbSelector = icon('m8 9l4-4l4 4m0 6l-4 4l-4-4')
/** texture */
export const TbTexture = icon('M6 3L3 6m18 12l-3 3M11 3l-8 8m13-8L3 16M21 3L3 21M21 8L8 21m13-8l-8 8')
/** login-2 / logout-2 — «Появление» и «Исчезновение» во вкладке «Анимации» */
export const TbLogin = icon('M9 8V6a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2v-2M3 12h13l-3-3m0 6l3-3')
export const TbLogout = icon('M10 8V6a2 2 0 0 1 2-2h7a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-7a2 2 0 0 1-2-2v-2M15 12H3l3-3m0 6l-3-3')
/** layout-board-split (выбрал пользователь 2026-12-06) — заголовок «Выравнивание»; «Расстановка» — TbLayoutGrid */
export const TbLayoutAlignBoxes = icon('M4 6a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zm10 0a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2h-2a2 2 0 0 1-2-2z')
/** magnet — прилипание на таймлайне (выбрал пользователь 2026-12-06) */
export const TbMagnet = icon('M4 13V5a2 2 0 0 1 2-2h1a2 2 0 0 1 2 2v8a2 2 0 0 0 6 0V5a2 2 0 0 1 2-2h1a2 2 0 0 1 2 2v8a8 8 0 0 1-16 0m0-5h5m6 0h4')

/** Залитые иконки Tabler: без обводки, только заливка currentColor. */
function solid(d: string) {
  return function TablerSolidIcon({ size = 16, className, style }: Props) {
    return <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" className={className} style={style}>
      <path d={d} fill="currentColor" />
    </svg>
  }
}

/** player-play-filled */
export const TbPlay = solid('M6 4v16a1 1 0 0 0 1.524.852l13-8a1 1 0 0 0 0-1.704l-13-8A1 1 0 0 0 6 4')
/** player-pause-filled */
export const TbPause = solid('M9 4H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h2a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2m8 0h-2a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h2a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2')
/** repeat — повтор воспроизведения */
export const TbRepeat = icon('M4 12V9a3 3 0 0 1 3-3h13m-3-3l3 3l-3 3m3 3v3a3 3 0 0 1-3 3H4m3 3l-3-3l3-3')
/** pointer — инструмент «Выделение» таймлайна (выбрал пользователь) */
export const TbPointer = icon('m14.185 13.14l5.644-2.202c1.625-.634 1.538-2.962-.13-3.473L5.38 3.083c-1.41-.431-2.73.888-2.298 2.298l4.382 14.318c.51 1.668 2.84 1.755 3.473.13l2.202-5.644a1.84 1.84 0 0 1 1.045-1.045')
/** scissors — инструмент «Лезвие» таймлайна (выбрал пользователь) */
export const TbBlade = icon('M4 17a3 3 0 1 0 6 0a3 3 0 1 0-6 0m10 0a3 3 0 1 0 6 0a3 3 0 1 0-6 0m-4.85-2.15L18 4M6 4l8.85 10.85')

// Кадрирование слоя (Tabler crop, выбрал пользователь)
export const TbCrop = icon('M8 5v10a1 1 0 0 0 1 1h10M5 8h10a1 1 0 0 1 1 1v10')

// «Меню» в шапке и окно «Рендер» — рисунки выбрал пользователь (2026-12-14)
/** files — «Новый» */
export const TbFiles = icon('M15 3v4a1 1 0 0 0 1 1h4 M18 17h-7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4l5 5v7a2 2 0 0 1-2 2 M16 17v2a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h2')
/** save-outline (Material Symbols, Google, Apache 2.0; выбрал пользователь) — «Сохранить». Рисунок залитым контуром */
export const MsSave = solid('M5 21q-.825 0-1.412-.587T3 19V5q0-.825.588-1.412T5 3h11.175q.4 0 .763.15t.637.425l2.85 2.85q.275.275.425.638t.15.762V19q0 .825-.587 1.413T19 21zM19 7.85L16.15 5H5v14h14zM12 18q1.25 0 2.125-.875T15 15t-.875-2.125T12 12t-2.125.875T9 15t.875 2.125T12 18m-5-8h7q.425 0 .713-.288T15 9V7q0-.425-.288-.712T14 6H7q-.425 0-.712.288T6 7v2q0 .425.288.713T7 10M5 7.85V19V5z')
/** save-as-outline (Material Symbols; выбрал пользователь) — «Сохранить как…» */
export const MsSaveAs = solid('M5 21q-.825 0-1.412-.587T3 19V5q0-.825.588-1.412T5 3h11.175q.4 0 .763.15t.637.425l2.85 2.85q.275.275.425.638t.15.762V11q0 .425-.288.713T20 12t-.712-.288T19 11V7.825L16.175 5H5v14h5q.425 0 .713.288T11 20t-.288.713T10 21zM5 5v14zm8 17v-1.65q0-.2.075-.387t.225-.338l5.225-5.2q.225-.225.5-.325t.55-.1q.3 0 .575.113t.5.337l.925.925q.2.225.313.5t.112.55t-.1.563t-.325.512l-5.2 5.2q-.15.15-.337.225T15.65 23H14q-.425 0-.712-.287T13 22m7.5-5.575l-.925-.925zm-6 5.075h.95l3.025-3.05l-.45-.475l-.475-.45l-3.05 3.025zm3.525-3.525l-.475-.45l.925.925zM7 10h7q.425 0 .713-.288T15 9V7q0-.425-.288-.712T14 6H7q-.425 0-.712.288T6 7v2q0 .425.288.713T7 10m5 8h.1l2.9-2.875V15q0-1.25-.875-2.125T12 12t-2.125.875T9 15t.875 2.125T12 18')
/** movie — «Рендер» */
export const TbMovie = icon('M4 6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zm4-2v16m8-16v16M4 8h4m-4 8h4m-4-4h16m-4-4h4m-4 8h4')
/** database — «Место на диске» */
export const TbDatabase = icon('M4 6a8 3 0 1 0 16 0A8 3 0 1 0 4 6 M4 6v6a8 3 0 0 0 16 0V6 M4 12v6a8 3 0 0 0 16 0v-6')
/** keyboard — «Горячие клавиши» */
export const TbKeyboard = icon('M2 8a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2zm4 2v.01m4-.01v.01m4-.01v.01m4-.01v.01M6 14v.01M18 14v.01M10 14l4 .01')
/** palette — «Тема» */
export const TbPalette = icon('M12 21a9 9 0 0 1 0-18c4.97 0 9 3.582 9 8c0 1.06-.474 2.078-1.318 2.828S17.693 15 16.5 15H14a2 2 0 0 0-1 3.75A1.3 1.3 0 0 1 12 21 M7.5 10.5a1 1 0 1 0 2 0a1 1 0 1 0-2 0m4-3a1 1 0 1 0 2 0a1 1 0 1 0-2 0m4 3a1 1 0 1 0 2 0a1 1 0 1 0-2 0')
/** layout-dashboard — «Раскладка» */
export const TbLayoutDashboard = icon('M4 6a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v1a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zm0 9a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zm10-9a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-2a2 2 0 0 1-2-2z')
/** video-filled — пресет «MP4 Студия» */
export const TbVideoFilled = solid('M20.117 7.625a1 1 0 0 0-.564.1L15 10v4l4.553 2.275A1 1 0 0 0 21 15.383V8.617a1 1 0 0 0-.883-.992 M5 5C3.355 5 2 6.355 2 8v8c0 1.645 1.355 3 3 3h8c1.645 0 3-1.355 3-3V8c0-1.645-1.355-3-3-3z')
/** device-mobile — пресет «Соцсети» */
export const TbDeviceMobile = icon('M6 5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2zm5-1h2m-1 13v.01')
/** world — пресет «Веб» */
export const TbWorld = icon('M3 12a9 9 0 1 0 18 0a9 9 0 0 0-18 0m.6-3h16.8M3.6 15h16.8 M11.5 3a17 17 0 0 0 0 18m1-18a17 17 0 0 1 0 18')
/** leaf — пресет «Веб (низкое)» */
export const TbLeaf = icon('M5 21c.5-4.5 2.5-8 7-10 M9 18c6.218 0 10.5-3.288 11-12V4h-4.014c-9 0-11.986 4-12 9c0 1 0 3 2 5z')
