// B站 protobuf 弹幕段 (DmSegMobileReply) 最小只读解析工具。
// 从顶层 field 1 (elems) 中提取每条弹幕的文本 content (field 7) 与时间 progress (field 2, 毫秒)。

export type DmElem = {
  /** 弹幕文本 */
  content: string;
  /** 时间(毫秒,相对视频) */
  progress: number;
};

export type SegParse = {
  elems: DmElem[];
};

const textDecoder = new TextDecoder();

export function readVarint(bytes: Uint8Array, pos: number): [number, number] {
  // 支持完整 64 位 varint(最多 10 字节)。
  // 原实现 shift>28 就 break,会把长 varint(如弹幕 dmid,int64)截断,
  // 导致后续字段 tag 全部错位 —— 这是 progress 读成 0、字段解析错乱的根因。
  let result = 0;
  let shift = 0;
  let b: number;
  do {
    b = bytes[pos++];
    result += (b & 0x7f) * Math.pow(2, shift);
    shift += 7;
    if (shift > 63) break;
  } while (b & 0x80);
  return [result, pos];
}

/** 在 elem 内部扫描字段,取 field7(text) 与 field2(progress, varint 或 4 字节) */
function decodeElemFields(data: Uint8Array): { content: string; progress: number } {
  let content = "";
  let progress = 0;
  let p = 0;
  while (p < data.length) {
    const [tag, q] = readVarint(data, p);
    p = q;
    const wire = tag & 7;
    const field = tag >>> 3;
    if (wire === 2) {
      const [len, q2] = readVarint(data, p);
      p = q2;
      const sub = data.subarray(p, p + len);
      if (field === 7) {
        content = textDecoder.decode(sub);
      } else if (field === 2 && len === 4) {
        progress = (sub[0] | (sub[1] << 8) | (sub[2] << 16) | (sub[3] << 24)) >>> 0;
      }
      p += len;
    } else if (wire === 0) {
      const [v, q2] = readVarint(data, p);
      p = q2;
      if (field === 2 && progress === 0) progress = v;
    } else if (wire === 5) {
      p += 4;
    } else if (wire === 1) {
      p += 8;
    } else {
      break;
    }
  }
  return { content, progress };
}

/** 解析顶层 DmSegMobileReply，提取所有弹幕条目。 */
export function parseSegments(buf: Uint8Array): SegParse {
  const elems: DmElem[] = [];
  let p = 0;
  while (p < buf.length) {
    const [tag, q] = readVarint(buf, p);
    p = q;
    const wire = tag & 7;
    const field = tag >>> 3;
    if (wire === 2) {
      const [len, q2] = readVarint(buf, p);
      p = q2;
      const end = p + len;
      if (field === 1) {
        const payload = buf.subarray(p, end);
        elems.push(decodeElemFields(payload));
      }
      p = end;
    } else if (wire === 0) {
      const [, q2] = readVarint(buf, p);
      p = q2;
    } else if (wire === 5) {
      p += 4;
    } else if (wire === 1) {
      p += 8;
    } else {
      break;
    }
  }
  return { elems };
}
