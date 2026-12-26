import { API_BASE, getStoredToken } from './api';

export interface CompressedImageResult {
  blob: Blob;
  dataUrl: string;
  width: number;
  height: number;
  originalBytes: number;
  compressedBytes: number;
  mimeType: string;
}

const MAX_RAW_BYTES = 10 * 1024 * 1024; // 10 MB raw upload limit
const TARGET_MAX_BYTES = 450 * 1024; // 450 KB compressed target
const MAX_DIMENSION = 800;

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read image data'));
    reader.readAsDataURL(blob);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Invalid image file'));
    img.src = src;
  });
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), type, quality);
  });
}

/**
 * Validates size/type and compresses an option photo using HTML5 Canvas.
 */
export async function compressOptionImage(file: File): Promise<CompressedImageResult> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Please choose a valid image file (JPEG, PNG, WebP, or GIF).');
  }
  if (file.size > MAX_RAW_BYTES) {
    throw new Error('Image is too large (maximum 10 MB before compression).');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImage(objectUrl);
    let width = img.naturalWidth || img.width;
    let height = img.naturalHeight || img.height;

    if (width > MAX_DIMENSION || height > MAX_DIMENSION) {
      const ratio = Math.min(MAX_DIMENSION / width, MAX_DIMENSION / height);
      width = Math.max(1, Math.round(width * ratio));
      height = Math.max(1, Math.round(height * ratio));
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context is not available');
    }
    ctx.drawImage(img, 0, 0, width, height);

    // Try WebP first, fallback to JPEG
    let mimeType = 'image/webp';
    let blob = await canvasToBlob(canvas, mimeType, 0.82);
    if (!blob || blob.type !== 'image/webp') {
      mimeType = 'image/jpeg';
      blob = await canvasToBlob(canvas, mimeType, 0.82);
    }

    // Step quality down if still over target size
    const qualities = [0.68, 0.52, 0.38];
    for (const q of qualities) {
      if (blob && blob.size <= TARGET_MAX_BYTES) break;
      const next = await canvasToBlob(canvas, mimeType, q);
      if (next) blob = next;
    }

    if (!blob) {
      throw new Error('Failed to compress image');
    }
    if (blob.size > 2 * 1024 * 1024) {
      throw new Error('Compressed image still exceeds 2 MB limit');
    }

    const dataUrl = await blobToDataUrl(blob);
    return {
      blob,
      dataUrl,
      width,
      height,
      originalBytes: file.size,
      compressedBytes: blob.size,
      mimeType: blob.type || mimeType,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function uploadOptionImage(
  questionnaireId: string,
  file: File
): Promise<{ url: string; dataUrl: string; originalName: string; compressedBytes: number; originalBytes: number }> {
  const compressed = await compressOptionImage(file);
  const token = getStoredToken();
  const res = await fetch(`${API_BASE}/questionnaires/${questionnaireId}/option-images`, {
    method: 'POST',
    headers: {
      'Content-Type': compressed.mimeType,
      'X-File-Name': encodeURIComponent(file.name),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: compressed.blob,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Upload failed (${res.status})`);
  }

  return {
    url: String(data.url),
    dataUrl: compressed.dataUrl,
    originalName: file.name,
    compressedBytes: compressed.compressedBytes,
    originalBytes: compressed.originalBytes,
  };
}

export async function uploadHeatmapImage(
  questionnaireId: string,
  file: File
): Promise<{ url: string; dataUrl: string; originalName: string; compressedBytes: number; originalBytes: number }> {
  const compressed = await compressOptionImage(file);
  const token = getStoredToken();
  const res = await fetch(`${API_BASE}/questionnaires/${questionnaireId}/heatmap-image`, {
    method: 'POST',
    headers: {
      'Content-Type': compressed.mimeType,
      'X-File-Name': encodeURIComponent(file.name),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: compressed.blob,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Upload failed (${res.status})`);
  }
  return {
    url: String(data.url),
    dataUrl: compressed.dataUrl,
    originalName: file.name,
    compressedBytes: compressed.compressedBytes,
    originalBytes: compressed.originalBytes,
  };
}
