/**
 * The arithmetic and the drawing behind the Media Library's image editor (src/components/media/ImageEditor.tsx).
 *
 * Nothing here touches the network or the database: an image and a list of edits go in, a File comes out. The preview and the
 * saved file are drawn by the same function (`drawEdited`), so what is saved is what was on screen. The geometry is pure and
 * tested in tests/imageEdit.test.mjs.
 *
 * Order of the edits, from the original outwards: quarter turns, flips, straightening (zoomed so no empty corner shows), then
 * the crop. `crop` is a fraction (0 to 1) of the turned image, so it does not depend on the size of the preview.
 */

export interface CropBox { x: number; y: number; width: number; height: number }

export interface ImageEdits {
  /** Quarter turns clockwise: 0 to 3. */
  turns: number;
  flipX: boolean;
  flipY: boolean;
  /** Straightening in degrees, -45 to 45. */
  angle: number;
  /** 100 leaves the picture as it is. */
  brightness: number;
  contrast: number;
  saturation: number;
  crop: CropBox;
}

export const FULL_CROP: CropBox = { x: 0, y: 0, width: 1, height: 1 };
export const noEdits: ImageEdits = {
  turns: 0, flipX: false, flipY: false, angle: 0, brightness: 100, contrast: 100, saturation: 100, crop: FULL_CROP,
};

/** Browsers refuse (or silently blank) a larger canvas; phones are the strictest. */
export const MAX_SIDE = 8192;
export const MAX_PIXELS = 16_000_000;
const MIN_CROP = 0.02;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** Size of the picture after its quarter turns. */
export const turnedSize = (width: number, height: number, turns: number) =>
  (turns % 2 ? { width: height, height: width } : { width, height });

/** How much a picture has to grow so that, tilted by `degrees`, it still covers its own frame. */
export const coverScale = (width: number, height: number, degrees: number) => {
  const radians = Math.abs(degrees) * (Math.PI / 180);
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  return Math.max((width * cos + height * sin) / width, (width * sin + height * cos) / height);
};

/** Keeps a crop inside the picture. */
export const boundCrop = (crop: CropBox): CropBox => {
  const width = clamp(crop.width, MIN_CROP, 1);
  const height = clamp(crop.height, MIN_CROP, 1);
  return { width, height, x: clamp(crop.x, 0, 1 - width), y: clamp(crop.y, 0, 1 - height) };
};

/**
 * The largest box of `ratio` (width / height, in pixels) that fits inside `crop`, around the same centre. `frame` is the turned
 * picture's size in pixels.
 */
export const fitRatio = (crop: CropBox, ratio: number, frame: { width: number; height: number }): CropBox => {
  const pixelWidth = crop.width * frame.width;
  const pixelHeight = crop.height * frame.height;
  const width = Math.min(pixelWidth, pixelHeight * ratio);
  const height = width / ratio;
  const next = { width: width / frame.width, height: height / frame.height };
  return boundCrop({
    ...next,
    x: crop.x + (crop.width - next.width) / 2,
    y: crop.y + (crop.height - next.height) / 2,
  });
};

export type Handle = 'move' | 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';

/**
 * A crop after dragging `handle` by (dx, dy), both fractions of the frame. With a `ratio` the opposite side or corner stays
 * where it is and the box keeps its shape.
 */
export const dragCrop = (
  start: CropBox, handle: Handle, dx: number, dy: number, ratio: number | null, frame: { width: number; height: number },
): CropBox => {
  if (handle === 'move') {
    return { ...start, x: clamp(start.x + dx, 0, 1 - start.width), y: clamp(start.y + dy, 0, 1 - start.height) };
  }
  const west = handle.includes('w');
  const east = handle.includes('e');
  const north = handle.includes('n');
  const south = handle.includes('s');
  let left = start.x;
  let top = start.y;
  let right = start.x + start.width;
  let bottom = start.y + start.height;
  if (west) left = clamp(left + dx, 0, right - MIN_CROP);
  if (east) right = clamp(right + dx, left + MIN_CROP, 1);
  if (north) top = clamp(top + dy, 0, bottom - MIN_CROP);
  if (south) bottom = clamp(bottom + dy, top + MIN_CROP, 1);
  if (!ratio) return { x: left, y: top, width: right - left, height: bottom - top };

  // The same shape, as fractions: a square on a wide picture is a tall fraction.
  const share = (ratio * frame.height) / frame.width;
  const sideways = west || east;
  const upright = north || south;
  let width = sideways && upright ? Math.max(right - left, (bottom - top) * share) : sideways ? right - left : (bottom - top) * share;
  // Room towards the dragged side; a side handle grows evenly around the middle of the other direction.
  const middleX = start.x + start.width / 2;
  const middleY = start.y + start.height / 2;
  const roomX = west ? right : east ? 1 - left : 2 * Math.min(middleX, 1 - middleX);
  const roomY = north ? bottom : south ? 1 - top : 2 * Math.min(middleY, 1 - middleY);
  width = Math.min(width, roomX, roomY * share);
  const height = width / share;
  return boundCrop({
    width,
    height,
    x: west ? right - width : east ? left : middleX - width / 2,
    y: north ? bottom - height : south ? top : middleY - height / 2,
  });
};

/** One quarter turn: the crop and the flips turn with the picture, so it looks like the picture on screen was turned. */
export const turnEdits = (edits: ImageEdits, clockwise: boolean): ImageEdits => {
  const { x, y, width, height } = edits.crop;
  return {
    ...edits,
    turns: (edits.turns + (clockwise ? 1 : 3)) % 4,
    flipX: edits.flipY,
    flipY: edits.flipX,
    crop: clockwise
      ? { x: 1 - y - height, y: x, width: height, height: width }
      : { x: y, y: 1 - x - width, width: height, height: width },
  };
};

/** A mirror image of what is on screen, crop and tilt included. */
export const flipEdits = (edits: ImageEdits, axis: 'x' | 'y'): ImageEdits => ({
  ...edits,
  angle: edits.angle ? -edits.angle : 0,
  ...(axis === 'x'
    ? { flipX: !edits.flipX, crop: { ...edits.crop, x: 1 - edits.crop.x - edits.crop.width } }
    : { flipY: !edits.flipY, crop: { ...edits.crop, y: 1 - edits.crop.y - edits.crop.height } }),
});

/** The crop in whole pixels of the original, never larger than a browser can draw. */
export const cropPixels = (crop: CropBox, frame: { width: number; height: number }) =>
  limitSize(Math.max(1, Math.round(crop.width * frame.width)), Math.max(1, Math.round(crop.height * frame.height)));

export const limitSize = (width: number, height: number) => {
  const scale = Math.min(1, MAX_SIDE / width, MAX_SIDE / height, Math.sqrt(MAX_PIXELS / (width * height)));
  return { width: Math.max(1, Math.floor(width * scale)), height: Math.max(1, Math.floor(height * scale)) };
};

/** Brightness, contrast and colour, written into the pixels: `ctx.filter` is missing in older Safari versions. */
export const adjustPixels = (data: Uint8ClampedArray, { brightness, contrast, saturation }: Pick<ImageEdits, 'brightness' | 'contrast' | 'saturation'>) => {
  const light = brightness / 100;
  const slope = contrast / 100;
  const colour = saturation / 100;
  for (let index = 0; index < data.length; index += 4) {
    const red = (data[index] * light - 128) * slope + 128;
    const green = (data[index + 1] * light - 128) * slope + 128;
    const blue = (data[index + 2] * light - 128) * slope + 128;
    const grey = red * 0.2126 + green * 0.7152 + blue * 0.0722;
    data[index] = grey + (red - grey) * colour;
    data[index + 1] = grey + (green - grey) * colour;
    data[index + 2] = grey + (blue - grey) * colour;
  }
};

/** Draws the edited picture (only its crop) over the whole of `canvas`, which is set to `size` first. */
export function drawEdited(
  canvas: HTMLCanvasElement,
  image: HTMLImageElement,
  edits: ImageEdits,
  size: { width: number; height: number },
  background = '',
): void {
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('This browser cannot edit images (it has no canvas).');
  const frame = turnedSize(image.naturalWidth, image.naturalHeight, edits.turns);
  if (background) {
    context.fillStyle = background;
    context.fillRect(0, 0, size.width, size.height);
  }
  context.imageSmoothingQuality = 'high';
  context.save();
  context.scale(size.width / (edits.crop.width * frame.width), size.height / (edits.crop.height * frame.height));
  context.translate(-edits.crop.x * frame.width, -edits.crop.y * frame.height);
  context.translate(frame.width / 2, frame.height / 2);
  const cover = coverScale(frame.width, frame.height, edits.angle);
  context.rotate((edits.angle * Math.PI) / 180);
  context.scale(cover, cover);
  context.scale(edits.flipX ? -1 : 1, edits.flipY ? -1 : 1);
  context.rotate((edits.turns * Math.PI) / 2);
  context.drawImage(image, -image.naturalWidth / 2, -image.naturalHeight / 2);
  context.restore();
  if (edits.brightness !== 100 || edits.contrast !== 100 || edits.saturation !== 100) {
    const pixels = context.getImageData(0, 0, size.width, size.height);
    adjustPixels(pixels.data, edits);
    context.putImageData(pixels, 0, 0);
  }
}

export type OutputType = 'image/jpeg' | 'image/png' | 'image/webp';
const EXTENSIONS: Record<OutputType, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

/** The type an edited copy is saved as unless the person picks another: its own when a browser can write it, else PNG. */
export const defaultOutputType = (mime: string): OutputType => {
  const type = mime.toLowerCase().replace('image/jpg', 'image/jpeg');
  return type in EXTENSIONS ? type as OutputType : 'image/png';
};

/** `beach.photo.JPG` becomes `beach.photo-edited.webp`; an already edited name does not grow a second ending. */
export const editedFileName = (name: string, type: OutputType) => {
  const base = (name.split(/[?#]/)[0].split(/[\\/]/).pop() || 'image').replace(/\.[a-z0-9]{2,5}$/i, '').replace(/-edited$/, '') || 'image';
  return `${base.slice(0, 100)}-edited.${EXTENSIONS[type]}`;
};

/** The finished file. A browser that cannot write `type` (WebP in older Safari) writes PNG instead, and the name follows. */
export async function exportEdited(
  image: HTMLImageElement, edits: ImageEdits, size: { width: number; height: number }, type: OutputType, quality: number, name: string,
): Promise<File> {
  const canvas = document.createElement('canvas');
  // JPEG has no transparency: without a background the see-through parts turn black.
  drawEdited(canvas, image, edits, limitSize(size.width, size.height), type === 'image/jpeg' ? '#ffffff' : '');
  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, type, type === 'image/png' ? undefined : quality / 100);
  });
  if (!blob) throw new Error('This browser could not create the edited image. Try a smaller size.');
  const written = defaultOutputType(blob.type);
  return new File([blob], editedFileName(name, written), { type: written });
}

/** Loads a library image so its pixels can be read. The other site has to allow that (Cloudinary and ImageKit do). */
export async function loadEditable(url: string): Promise<{ image: HTMLImageElement; mime: string; release: () => void }> {
  // A copy the browser kept from an ordinary <img> can lack the permission header, so a refused read is tried once more, fresh.
  const response = await fetch(url, { credentials: 'omit' }).catch(() => fetch(url, { credentials: 'omit', cache: 'reload' }).catch(() => null));
  if (!response) {
    throw new Error('The website this image is stored on does not let other sites edit it. Download the image, upload it here, and edit that copy.');
  }
  if (!response.ok) throw new Error(`The image could not be opened (HTTP ${response.status}).`);
  const blob = await response.blob();
  const address = URL.createObjectURL(blob);
  const image = new Image();
  image.src = address;
  try {
    await image.decode();
    if (!image.naturalWidth || !image.naturalHeight) throw new Error('no size');
  } catch {
    URL.revokeObjectURL(address);
    throw new Error('This browser cannot open this file as an image.');
  }
  return { image, mime: blob.type, release: () => URL.revokeObjectURL(address) };
}
