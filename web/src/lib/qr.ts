import { deflateSync, inflateSync, strFromU8, strToU8 } from 'fflate';
import QRCode from 'qrcode';

/**
 * BRM1 Compact QR Wire Protocol
 *
 * Pure printable ASCII (A-Z, a-z, 0-9, -, _, :, /) so USB 2D barcode scanners
 * (keyboard wedge mode) never choke on tabs, newlines, or non-ASCII characters.
 *
 * Frame format:
 *   BRM1:<transferId>:<index>/<total>:<base64url(deflateRaw(json))>
 */

const PREFIX = 'BRM1';
const DEFAULT_MAX_CHUNK_CHARS = 320; // Keeps every QR code low-density & instant-scan

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(b64u: string): Uint8Array {
  const pad = b64u.length % 4 === 0 ? '' : '='.repeat(4 - (b64u.length % 4));
  const b64 = b64u.replace(/-/g, '+').replace(/_/g, '/') + pad;
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function randomTransferId(): string {
  const chars = 'abcdefghjkmnpqrstuvwxyz23456789';
  let id = '';
  const buf = new Uint8Array(6);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(buf);
  } else {
    for (let i = 0; i < buf.length; i++) buf[i] = Math.floor(Math.random() * 256);
  }
  for (const b of buf) {
    id += chars[b % chars.length];
  }
  return id;
}

/** Encodes any JSON-serializable object into one or more compact BRM1 QR frames. */
export function encodeQrFrames(payload: unknown, maxChunkChars = DEFAULT_MAX_CHUNK_CHARS): string[] {
  const jsonBytes = strToU8(JSON.stringify(payload));
  const compressed = deflateSync(jsonBytes, { level: 9 });
  const encoded = bytesToBase64Url(compressed);

  const transferId = randomTransferId();
  const total = Math.max(1, Math.ceil(encoded.length / maxChunkChars));
  const frames: string[] = [];
  for (let i = 0; i < total; i++) {
    const slice = encoded.slice(i * maxChunkChars, (i + 1) * maxChunkChars);
    frames.push(`${PREFIX}:${transferId}:${i + 1}/${total}:${slice}`);
  }
  return frames;
}

/** Renders a single QR frame to a crisp high-contrast PNG data URL (white quiet zone for reliable scanning in dark mode!). */
export async function renderQrDataUrl(frame: string): Promise<string> {
  return QRCode.toDataURL(frame, {
    errorCorrectionLevel: 'M',
    margin: 4,
    scale: 6,
  });
}

export interface ParsedFrame {
  transferId: string;
  index: number; // 1-based
  total: number;
  data: string;
}

export function parseQrFrame(raw: string): ParsedFrame | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith(`${PREFIX}:`)) return null;
  const parts = trimmed.split(':');
  if (parts.length !== 4) return null;
  const [, transferId, frac, data] = parts;
  const [idxStr, totalStr] = frac.split('/');
  const index = Number(idxStr);
  const total = Number(totalStr);
  if (!transferId || !Number.isInteger(index) || !Number.isInteger(total) || index < 1 || total < 1 || total > 4096 || index > total) {
    return null;
  }
  return { transferId, index, total, data };
}

export interface AssembleResult<T = unknown> {
  status: 'ignored' | 'partial' | 'complete' | 'error';
  transferId?: string;
  received?: number;
  total?: number;
  missingIndices?: number[];
  payload?: T;
  error?: string;
}

/** Collects single-frame or multi-frame BRM1 QR scans in any order until complete. */
export class QrChunkAssembler {
  private activeId = '';
  private total = 0;
  private chunks = new Map<number, string>();

  reset(): void {
    this.activeId = '';
    this.total = 0;
    this.chunks.clear();
  }

  get progress(): { transferId: string; received: number; total: number; receivedSet: Set<number> } {
    return {
      transferId: this.activeId,
      received: this.chunks.size,
      total: this.total,
      receivedSet: new Set(this.chunks.keys()),
    };
  }

  accept<T = unknown>(raw: string): AssembleResult<T> {
    const trimmed = raw.trim();
    if (!trimmed) return { status: 'ignored' };

    // Also accept raw JSON directly (helpful for paste/debug/external scanners)
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
      try {
        const payload = JSON.parse(trimmed) as T;
        this.reset();
        return { status: 'complete', received: 1, total: 1, payload };
      } catch (err) {
        return { status: 'error', error: err instanceof Error ? err.message : 'Invalid JSON scan' };
      }
    }

    const parsed = parseQrFrame(trimmed);
    if (!parsed) {
      return { status: 'error', error: 'Unrecognized QR format (expected BRM1:...)' };
    }

    // Starting a new transfer clears stale partial state from a previous phone
    if (parsed.transferId !== this.activeId || parsed.total !== this.total) {
      this.activeId = parsed.transferId;
      this.total = parsed.total;
      this.chunks.clear();
    }

    this.chunks.set(parsed.index, parsed.data);

    if (this.chunks.size < this.total) {
      const missingIndices: number[] = [];
      for (let i = 1; i <= this.total; i++) {
        if (!this.chunks.has(i)) missingIndices.push(i);
      }
      return {
        status: 'partial',
        transferId: this.activeId,
        received: this.chunks.size,
        total: this.total,
        missingIndices,
      };
    }

    // Reassemble in order
    let combined = '';
    for (let i = 1; i <= this.total; i++) {
      combined += this.chunks.get(i) ?? '';
    }

    try {
      const compressed = base64UrlToBytes(combined);
      const rawBytes = inflateSync(compressed);
      const payload = JSON.parse(strFromU8(rawBytes)) as T;
      const doneId = this.activeId;
      const doneTotal = this.total;
      this.reset();
      return {
        status: 'complete',
        transferId: doneId,
        received: doneTotal,
        total: doneTotal,
        payload,
      };
    } catch (err) {
      this.reset();
      return {
        status: 'error',
        error: `Failed to decode QR payload: ${err instanceof Error ? err.message : 'corrupt data'}`,
      };
    }
  }
}
