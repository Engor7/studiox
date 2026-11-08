// Минимальная работа с ONNX-protobuf без зависимостей.
//
// Зачем: WebGPU в Chrome даёт шейдеру не больше 10 storage-буферов, а onnxruntime-web компилирует операцию Split
// в один шейдер «вход + все выходы». У BiRefNet/BEN2 есть Split на 16+ выходов → модель не запускается.
// Решение: на лету заменить широкий Split деревом из Split'ов, у каждого не больше `maxOutputs` выходов.
// Математически граф не меняется.

const WIRE_VARINT = 0
const WIRE_I64 = 1
const WIRE_LEN = 2
const WIRE_I32 = 5

// --- чтение ---

interface Field {
  field: number
  wire: number
  /** начало тега (для копирования поля целиком) */
  start: number
  /** начало значения */
  valueStart: number
  /** конец поля */
  end: number
}

function readVarint(buf: Uint8Array, pos: number): [number, number] {
  let result = 0
  let mul = 1
  let b: number
  do {
    b = buf[pos++]
    result += (b & 0x7f) * mul
    mul *= 128
  } while (b & 0x80)
  return [result, pos]
}

function readBigVarint(buf: Uint8Array, pos: number): [bigint, number] {
  let result = 0n
  let shift = 0n
  let b: number
  do {
    b = buf[pos++]
    result |= BigInt(b & 0x7f) << shift
    shift += 7n
  } while (b & 0x80)
  return [BigInt.asIntN(64, result), pos]
}

function* fields(buf: Uint8Array, start = 0, end = buf.length): Generator<Field> {
  let pos = start
  while (pos < end) {
    const fieldStart = pos
    const [tag, p1] = readVarint(buf, pos)
    pos = p1
    const field = Math.floor(tag / 8)
    const wire = tag & 7
    let valueStart = pos
    switch (wire) {
      case WIRE_VARINT:
        while (buf[pos++] & 0x80);
        break
      case WIRE_I64:
        pos += 8
        break
      case WIRE_LEN: {
        const [len, p2] = readVarint(buf, pos)
        valueStart = p2
        pos = p2 + len
        break
      }
      case WIRE_I32:
        pos += 4
        break
      default:
        throw new Error(`ONNX: неизвестный wire type ${wire}`)
    }
    yield { field, wire, start: fieldStart, valueStart, end: pos }
  }
}

const dec = new TextDecoder()
const str = (buf: Uint8Array, f: Field) => dec.decode(buf.subarray(f.valueStart, f.end))

// --- запись ---

class Writer {
  private chunks: Uint8Array[] = []
  private size = 0

  bytes(b: Uint8Array) {
    this.chunks.push(b)
    this.size += b.length
    return this
  }

  varint(v: number | bigint) {
    const out: number[] = []
    let x = BigInt.asUintN(64, typeof v === 'bigint' ? v : BigInt(v))
    do {
      let byte = Number(x & 0x7fn)
      x >>= 7n
      if (x) byte |= 0x80
      out.push(byte)
    } while (x)
    return this.bytes(new Uint8Array(out))
  }

  tag(field: number, wire: number) {
    return this.varint(field * 8 + wire)
  }

  len(field: number, payload: Uint8Array) {
    return this.tag(field, WIRE_LEN).varint(payload.length).bytes(payload)
  }

  string(field: number, s: string) {
    return this.len(field, new TextEncoder().encode(s))
  }

  int(field: number, v: number | bigint) {
    return this.tag(field, WIRE_VARINT).varint(v)
  }

  get length() {
    return this.size
  }

  finish() {
    const out = new Uint8Array(this.size)
    let o = 0
    for (const c of this.chunks) {
      out.set(c, o)
      o += c.length
    }
    return out
  }

  /** Отдаёт куски без склейки (для больших моделей — без лишней копии). */
  parts() {
    return this.chunks
  }
}

// --- модель ---

interface NodeInfo {
  field: Field
  opType: string
  domain: string
  name: string
  inputs: string[]
  outputs: string[]
  /** сырые байты атрибутов (AttributeProto) по имени */
  attrs: Map<string, Uint8Array>
}

function parseNode(buf: Uint8Array, f: Field): NodeInfo {
  const n: NodeInfo = { field: f, opType: '', domain: '', name: '', inputs: [], outputs: [], attrs: new Map() }
  for (const x of fields(buf, f.valueStart, f.end)) {
    if (x.field === 1) n.inputs.push(str(buf, x))
    else if (x.field === 2) n.outputs.push(str(buf, x))
    else if (x.field === 3) n.name = str(buf, x)
    else if (x.field === 4) n.opType = str(buf, x)
    else if (x.field === 7) n.domain = str(buf, x)
    else if (x.field === 5) {
      let name = ''
      for (const a of fields(buf, x.valueStart, x.end)) if (a.field === 1) name = str(buf, a)
      n.attrs.set(name, buf.subarray(x.valueStart, x.end))
    }
  }
  return n
}

function attrInt(attr: Uint8Array | undefined): number | null {
  if (!attr) return null
  for (const a of fields(attr)) if (a.field === 3) return Number(readBigVarint(attr, a.valueStart)[0])
  return null
}

function attrInts(attr: Uint8Array | undefined): number[] | null {
  if (!attr) return null
  const out: number[] = []
  for (const a of fields(attr)) {
    if (a.field !== 8) continue
    if (a.wire === WIRE_LEN) {
      let p = a.valueStart
      while (p < a.end) {
        const [v, np] = readBigVarint(attr, p)
        out.push(Number(v))
        p = np
      }
    } else out.push(Number(readBigVarint(attr, a.valueStart)[0]))
  }
  return out
}

function attrTensor(attr: Uint8Array | undefined): Uint8Array | null {
  if (!attr) return null
  for (const a of fields(attr)) if (a.field === 5) return attr.subarray(a.valueStart, a.end)
  return null
}

/** Читает int64-тензор (TensorProto). */
function tensorInt64(t: Uint8Array): number[] | null {
  let dataType = 0
  const values: number[] = []
  let raw: Uint8Array | null = null
  for (const x of fields(t)) {
    if (x.field === 2) dataType = readVarint(t, x.valueStart)[0]
    else if (x.field === 9) raw = t.subarray(x.valueStart, x.end)
    else if (x.field === 7) {
      if (x.wire === WIRE_LEN) {
        let p = x.valueStart
        while (p < x.end) {
          const [v, np] = readBigVarint(t, p)
          values.push(Number(v))
          p = np
        }
      } else values.push(Number(readBigVarint(t, x.valueStart)[0]))
    }
  }
  if (dataType !== 7) return null // INT64
  if (raw) {
    const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength)
    for (let i = 0; i + 8 <= raw.byteLength; i += 8) values.push(Number(dv.getBigInt64(i, true)))
  }
  return values
}

function tensorName(t: Uint8Array) {
  for (const x of fields(t)) if (x.field === 8) return str(t, x)
  return ''
}

function encodeInt64Tensor(name: string, values: number[]) {
  const raw = new Uint8Array(values.length * 8)
  const dv = new DataView(raw.buffer)
  values.forEach((v, i) => dv.setBigInt64(i * 8, BigInt(v), true))
  return new Writer().int(1, values.length).int(2, 7).string(8, name).len(9, raw).finish()
}

function encodeIntAttr(name: string, v: number) {
  return new Writer().string(1, name).int(3, v).int(20, 2).finish() // type INT
}

function encodeIntsAttr(name: string, vs: number[]) {
  const w = new Writer().string(1, name)
  for (const v of vs) w.int(8, v)
  return w.int(20, 7).finish() // type INTS
}

function encodeNode(n: { inputs: string[]; outputs: string[]; name: string; opType: string; attrs: Uint8Array[] }) {
  const w = new Writer()
  for (const i of n.inputs) w.string(1, i)
  for (const o of n.outputs) w.string(2, o)
  w.string(3, n.name).string(4, n.opType)
  for (const a of n.attrs) w.len(5, a)
  return w.finish()
}

function chunkSizes(total: number, max: number) {
  const groups = Math.ceil(total / max)
  const base = Math.floor(total / groups)
  const extra = total % groups
  return Array.from({ length: groups }, (_, i) => base + (i < extra ? 1 : 0))
}

export interface OnnxInfo {
  opset: number
  inputType: number
  outputType: number
  patchedNodes: number
}

const ELEM_FLOAT = 1

function valueElemType(buf: Uint8Array, f: Field): number {
  // ValueInfoProto.type(2) → TypeProto.tensor_type(1) → elem_type(1)
  for (const a of fields(buf, f.valueStart, f.end)) {
    if (a.field !== 2) continue
    for (const b of fields(buf, a.valueStart, a.end)) {
      if (b.field !== 1) continue
      for (const c of fields(buf, b.valueStart, b.end)) if (c.field === 1) return readVarint(buf, c.valueStart)[0]
    }
  }
  return ELEM_FLOAT
}

/**
 * Заменяет Split с числом выходов > maxOutputs деревом Split'ов, а Concat с числом входов > maxOutputs —
 * деревом Concat'ов. Возвращает новые байты модели
 * (или исходные, если править нечего) и информацию о входах/выходах.
 */
export function patchOnnx(model: Uint8Array, maxOutputs = 6): { bytes: Uint8Array; info: OnnxInfo } {
  let opset = 0
  let graphField: Field | null = null
  for (const f of fields(model)) {
    if (f.field === 7) graphField = f
    else if (f.field === 8) {
      let domain = ''
      let version = 0
      for (const x of fields(model, f.valueStart, f.end)) {
        if (x.field === 1) domain = str(model, x)
        else if (x.field === 2) version = readVarint(model, x.valueStart)[0]
      }
      if (domain === '' || domain === 'ai.onnx') opset = version
    }
  }
  if (!graphField) throw new Error('ONNX: в модели нет графа')
  const g = graphField

  // Константы: инициализаторы и Constant-ноды (для чтения размеров split)
  const constTensors = new Map<string, Uint8Array>()
  const nodes: NodeInfo[] = []
  let inputType = ELEM_FLOAT
  let outputType = ELEM_FLOAT
  let firstInput = true
  let firstOutput = true
  const initNames = new Set<string>()
  for (const f of fields(model, g.valueStart, g.end)) {
    if (f.field === 5) {
      const t = model.subarray(f.valueStart, f.end)
      const name = tensorName(t)
      initNames.add(name)
      constTensors.set(name, t)
    } else if (f.field === 1) {
      nodes.push(parseNode(model, f))
    }
  }
  for (const f of fields(model, g.valueStart, g.end)) {
    if (f.field === 11) {
      let name = ''
      for (const x of fields(model, f.valueStart, f.end)) if (x.field === 1) name = str(model, x)
      if (firstInput && !initNames.has(name)) {
        inputType = valueElemType(model, f)
        firstInput = false
      }
    } else if (f.field === 12 && firstOutput) {
      outputType = valueElemType(model, f)
      firstOutput = false
    }
  }
  for (const n of nodes) {
    if (n.opType === 'Constant' && n.outputs.length === 1) {
      const t = attrTensor(n.attrs.get('value'))
      if (t) constTensors.set(n.outputs[0], t)
    }
  }

  const replacements = new Map<number, Uint8Array[]>() // ключ — смещение ноды в файле
  const newInits: Uint8Array[] = []
  let uid = 0

  for (const n of nodes) {
    const std = n.domain === '' || n.domain === 'ai.onnx'
    // Concat с кучей входов → дерево Concat'ов (ассоциативность по одной оси)
    if (std && n.opType === 'Concat' && n.inputs.length > maxOutputs && n.outputs.length === 1) {
      const axisAttr = encodeIntAttr('axis', attrInt(n.attrs.get('axis')) ?? 0)
      const prefix = `${n.name || 'concat'}__cx${uid++}`
      const mkConcat = (inputs: string[], output: string, name: string) =>
        encodeNode({ inputs, outputs: [output], name, opType: 'Concat', attrs: [axisAttr] })
      const out: Uint8Array[] = []
      let level = n.inputs
      let depth = 0
      while (level.length > maxOutputs) {
        const next: string[] = []
        let k = 0
        chunkSizes(level.length, maxOutputs).forEach((c, i) => {
          const grp = level.slice(k, k + c)
          k += c
          if (grp.length === 1) next.push(grp[0])
          else {
            const o = `${prefix}_d${depth}_${i}`
            out.push(mkConcat(grp, o, o))
            next.push(o)
          }
        })
        level = next
        depth++
      }
      out.push(mkConcat(level, n.outputs[0], `${prefix}_root`))
      replacements.set(n.field.start, out)
      continue
    }
    if (n.opType !== 'Split' || !std || n.outputs.length <= maxOutputs) continue
    const N = n.outputs.length
    const axis = attrInt(n.attrs.get('axis')) ?? 0
    let sizes: number[] | null = null
    if (opset >= 13) {
      const splitInput = n.inputs[1]
      if (splitInput) {
        const t = constTensors.get(splitInput)
        sizes = t ? tensorInt64(t) : null
        if (!sizes) continue // размеры вычисляются в рантайме — оставляем как есть
      }
    } else {
      sizes = attrInts(n.attrs.get('split'))
    }

    const groupCounts = chunkSizes(N, maxOutputs)
    const prefix = `${n.name || 'split'}__sx${uid++}`
    const axisAttr = encodeIntAttr('axis', axis)
    const out: Uint8Array[] = []

    // Группы выходов
    const groups: string[][] = []
    let k = 0
    for (const c of groupCounts) {
      groups.push(n.outputs.slice(k, k + c))
      k += c
    }

    const mkSplit = (input: string, outputs: string[], partSizes: number[] | null, name: string) => {
      const attrs = [axisAttr]
      const inputs = [input]
      if (partSizes) {
        if (opset >= 13) {
          const initName = `${name}__sizes`
          newInits.push(encodeInt64Tensor(initName, partSizes))
          inputs.push(initName)
        } else {
          attrs.push(encodeIntsAttr('split', partSizes))
        }
      } else if (opset >= 18) {
        attrs.push(encodeIntAttr('num_outputs', outputs.length))
      }
      return encodeNode({ inputs, outputs, name, opType: 'Split', attrs })
    }

    if (sizes) {
      if (sizes.length !== N) continue
      let s = 0
      const groupSizes = groups.map((grp) => {
        const part = sizes!.slice(s, s + grp.length)
        s += grp.length
        return part
      })
      const groupOut = groups.map((grp, i) => (grp.length === 1 ? grp[0] : `${prefix}_g${i}`))
      out.push(mkSplit(n.inputs[0], groupOut, groupSizes.map((p) => p.reduce((a, b) => a + b, 0)), `${prefix}_root`))
      groups.forEach((grp, i) => {
        if (grp.length > 1) out.push(mkSplit(groupOut[i], grp, groupSizes[i], `${prefix}_leaf${i}`))
      })
    } else {
      // Равное деление: нужно, чтобы группы были одинаковыми
      if (!groupCounts.every((c) => c === groupCounts[0])) continue
      const groupOut = groups.map((grp, i) => (grp.length === 1 ? grp[0] : `${prefix}_g${i}`))
      out.push(mkSplit(n.inputs[0], groupOut, null, `${prefix}_root`))
      groups.forEach((grp, i) => {
        if (grp.length > 1) out.push(mkSplit(groupOut[i], grp, null, `${prefix}_leaf${i}`))
      })
    }
    replacements.set(n.field.start, out)
  }

  const info: OnnxInfo = { opset, inputType, outputType, patchedNodes: replacements.size }
  if (replacements.size === 0) return { bytes: model, info }

  // Пересобираем GraphProto
  const gw = new Writer()
  for (const f of fields(model, g.valueStart, g.end)) {
    const rep = replacements.get(f.start)
    if (rep) for (const nodeBytes of rep) gw.len(1, nodeBytes)
    else gw.bytes(model.subarray(f.start, f.end))
  }
  for (const t of newInits) gw.len(5, t)

  // Пересобираем ModelProto
  const mw = new Writer()
  for (const f of fields(model)) {
    if (f.start === g.start) {
      mw.tag(7, WIRE_LEN).varint(gw.length)
      for (const p of gw.parts()) mw.bytes(p)
    } else mw.bytes(model.subarray(f.start, f.end))
  }
  return { bytes: mw.finish(), info }
}

/** Диагностика: операции с большим числом входов/выходов. */
export function wideOps(model: Uint8Array, threshold = 8) {
  let graphField: Field | null = null
  for (const f of fields(model)) if (f.field === 7) graphField = f
  if (!graphField) return []
  const out: { op: string; name: string; inputs: number; outputs: number }[] = []
  for (const f of fields(model, graphField.valueStart, graphField.end)) {
    if (f.field !== 1) continue
    const n = parseNode(model, f)
    if (n.inputs.length + n.outputs.length > threshold) {
      out.push({ op: n.opType, name: n.name, inputs: n.inputs.length, outputs: n.outputs.length })
    }
  }
  return out
}
