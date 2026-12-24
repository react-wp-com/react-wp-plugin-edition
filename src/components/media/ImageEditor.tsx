import { useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import type { MediaItem } from '../../lib/types';
import {
  FULL_CROP, boundCrop, cropPixels, defaultOutputType, dragCrop, drawEdited, exportEdited, fitRatio, flipEdits, limitSize, loadEditable,
  noEdits, turnEdits, turnedSize, type CropBox, type Handle, type ImageEdits, type OutputType,
} from '../../lib/imageEdit';
import styles from './ImageEditor.module.css';

export type ImageEditorPreset = 'free' | 'profile';

interface ImageEditorProps {
  item: MediaItem;
  /** The shape to start with. The profile screen starts with a square, 512 × 512. */
  preset?: ImageEditorPreset;
  /** The verb of the second save button, when the library was opened to pick an image. */
  useLabel?: string;
  onClose: () => void;
  /** Uploads the edited copy. `use` is true for "save and use". Rejects with a sentence to show. */
  onSave: (file: File, use: boolean) => Promise<void>;
}

interface Shape { id: string; label: string; ratio: number | null; width?: number; round?: boolean }

const SHAPES: Shape[] = [
  { id: 'free', label: 'Free', ratio: null },
  { id: 'profile', label: 'Profile picture', ratio: 1, width: 512, round: true },
  { id: 'square', label: 'Square 1:1', ratio: 1 },
  { id: '4x3', label: '4:3', ratio: 4 / 3 },
  { id: '3x2', label: '3:2', ratio: 3 / 2 },
  { id: '16x9', label: 'Wide 16:9', ratio: 16 / 9 },
  { id: 'share', label: 'Social share', ratio: 1200 / 630, width: 1200 },
  { id: '3x4', label: 'Portrait 3:4', ratio: 3 / 4 },
];

const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const SLIDERS: Array<['brightness' | 'contrast' | 'saturation', string]> = [
  ['brightness', 'Brightness'], ['contrast', 'Contrast'], ['saturation', 'Colour'],
];
const PREVIEW_SIDE = 1000;

/**
 * Crop, turn, straighten, resize and adjust one library image. The result is always saved as a NEW library item: the original
 * file and its address stay as they are, so pages that already show it do not change.
 */
export default function ImageEditor({ item, preset = 'free', useLabel, onClose, onSave }: ImageEditorProps) {
  const [image, setImage] = useState<HTMLImageElement | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [edits, setEdits] = useState<ImageEdits>(noEdits);
  const [shapeId, setShapeId] = useState('free');
  // null: the crop's own pixels. A number: the width asked for (the height follows the crop).
  const [outWidth, setOutWidth] = useState<number | null>(null);
  const [type, setType] = useState<OutputType>('image/jpeg');
  const [quality, setQuality] = useState(90);
  const dialog = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const drag = useRef<{ handle: Handle; x: number; y: number; crop: CropBox } | null>(null);
  const headingId = useId();

  const shape = SHAPES.find((entry) => entry.id === shapeId) || SHAPES[0];
  const frame = useMemo(
    () => (image ? turnedSize(image.naturalWidth, image.naturalHeight, edits.turns) : { width: 1, height: 1 }),
    [edits.turns, image],
  );

  const applyShape = useCallback((next: Shape, size: { width: number; height: number }) => {
    setShapeId(next.id);
    setOutWidth(next.width ?? null);
    const { ratio } = next;
    if (ratio) setEdits((current) => ({ ...current, crop: fitRatio(FULL_CROP, ratio, size) }));
  }, []);

  useEffect(() => {
    let active = true;
    let release = () => {};
    loadEditable(item.url)
      .then((loaded) => {
        if (!active) { loaded.release(); return; }
        release = loaded.release;
        setImage(loaded.image);
        setType(defaultOutputType(loaded.mime || item.mime_type || ''));
        const start = SHAPES.find((entry) => entry.id === preset);
        if (start?.ratio) applyShape(start, { width: loaded.image.naturalWidth, height: loaded.image.naturalHeight });
      })
      .catch((loadError: unknown) => { if (active) setError(loadError instanceof Error ? loadError.message : 'The image could not be opened.'); });
    return () => { active = false; release(); };
  }, [applyShape, item.mime_type, item.url, preset]);

  // Focus moves into the editor and goes back to where it was when it closes.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    dialog.current?.focus();
    return () => before?.focus?.();
  }, []);

  // The preview is the whole picture with every edit except the crop, which is the box drawn over it.
  useEffect(() => {
    if (!image || !canvas.current) return undefined;
    const target = canvas.current;
    const handle = requestAnimationFrame(() => {
      const scale = Math.min(1, PREVIEW_SIDE / Math.max(frame.width, frame.height));
      try {
        drawEdited(target, image, { ...edits, crop: FULL_CROP }, {
          width: Math.max(1, Math.round(frame.width * scale)), height: Math.max(1, Math.round(frame.height * scale)),
        });
      } catch (drawError: unknown) {
        setError(drawError instanceof Error ? drawError.message : 'The preview could not be drawn.');
      }
    });
    return () => cancelAnimationFrame(handle);
    // The crop is left out on purpose: dragging it does not change the picture underneath.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [image, frame, edits.turns, edits.flipX, edits.flipY, edits.angle, edits.brightness, edits.contrast, edits.saturation]);

  const crop = edits.crop;
  const natural = cropPixels(crop, frame);
  const cropRatio = shape.ratio || (crop.width * frame.width) / (crop.height * frame.height);
  const output = outWidth ? limitSize(outWidth, Math.max(1, Math.round(outWidth / cropRatio))) : natural;
  const enlarged = output.width > natural.width;
  const changed = JSON.stringify(edits) !== JSON.stringify(noEdits) || (outWidth !== null && output.width !== natural.width);

  const setCrop = (next: CropBox) => setEdits((current) => ({ ...current, crop: next }));

  const startDrag = (event: PointerEvent<HTMLElement>, handle: Handle) => {
    if (busy || event.button > 0) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { handle, x: event.clientX, y: event.clientY, crop };
  };
  const moveDrag = (event: PointerEvent<HTMLElement>) => {
    const box = stage.current?.getBoundingClientRect();
    if (!drag.current || !box?.width) return;
    event.stopPropagation();
    const { handle, x, y, crop: from } = drag.current;
    setCrop(dragCrop(from, handle, (event.clientX - x) / box.width, (event.clientY - y) / box.height, shape.ratio, frame));
  };
  const endDrag = () => { drag.current = null; };

  /** Arrows move the crop; with Shift they change its size from the bottom right corner. */
  const cropKeys = (event: KeyboardEvent<HTMLElement>) => {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!step || busy) return;
    event.preventDefault();
    const [dx, dy] = [step[0] * 0.01, step[1] * 0.01];
    if (!event.shiftKey) setCrop(dragCrop(crop, 'move', dx, dy, null, frame));
    else setCrop(dragCrop(crop, dx ? 'e' : 's', dx, dy, shape.ratio, frame));
  };

  const turn = (clockwise: boolean) => {
    const next = turnEdits(edits, clockwise);
    const size = { width: frame.height, height: frame.width };
    setEdits(shape.ratio ? { ...next, crop: fitRatio(FULL_CROP, shape.ratio, size) } : { ...next, crop: boundCrop(next.crop) });
  };

  const reset = () => { setEdits(noEdits); setShapeId('free'); setOutWidth(null); };

  const save = async (use: boolean) => {
    if (!image || busy) return;
    setBusy(true);
    setError('');
    try {
      await onSave(await exportEdited(image, edits, output, type, quality, item.file_name || item.title || item.url), use);
    } catch (saveError: unknown) {
      setError(saveError instanceof Error ? saveError.message : 'The edited image could not be saved.');
      setBusy(false);
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // The library may be open inside an editor's form, and its own key handling must not see these keys.
    event.stopPropagation();
    if (event.key === 'Escape' && !busy) onClose();
    if (event.key === 'Enter' && event.target instanceof HTMLInputElement) event.preventDefault();
    if (event.key !== 'Tab' || !dialog.current) return;
    const stops = [...dialog.current.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), [tabindex="0"]')];
    const first = stops[0];
    const last = stops[stops.length - 1];
    if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) { event.preventDefault(); last?.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
  };

  const percent = (value: number) => `${value * 100}%`;

  return (
    <div className={styles.backdrop}>
      <div ref={dialog} className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby={headingId} tabIndex={-1} onKeyDown={onKeyDown}>
        <div className={styles.header}>
          <h2 id={headingId}>Edit image</h2>
          <button type="button" className={styles.close} onClick={onClose} disabled={busy} aria-label="Close the image editor">✕</button>
        </div>
        {error && <p className={styles.error} role="alert">{error}</p>}

        <div className={styles.layout}>
          <div className={styles.canvasArea}>
            {!image ? !error && <p className={styles.muted} role="status">Opening the image…</p> : (
              <div ref={stage} className={styles.stage} style={{ aspectRatio: `${frame.width} / ${frame.height}`, '--rwp-image-ratio': frame.width / frame.height } as CSSProperties}>
                <canvas ref={canvas} className={styles.canvas} />
                <div
                  className={`${styles.crop} ${shape.round ? styles.cropRound : ''}`}
                  style={{ left: percent(crop.x), top: percent(crop.y), width: percent(crop.width), height: percent(crop.height) }}
                  role="group"
                  tabIndex={0}
                  aria-label="Crop area. Arrow keys move it, Shift and arrow keys resize it."
                  onKeyDown={cropKeys}
                  onPointerDown={(event) => startDrag(event, 'move')}
                  onPointerMove={moveDrag}
                  onPointerUp={endDrag}
                  onPointerCancel={endDrag}
                >
                  {HANDLES.map((handle) => (
                    <span key={handle} className={styles.handle} data-handle={handle} aria-hidden="true"
                      onPointerDown={(event) => startDrag(event, handle)} onPointerMove={moveDrag} onPointerUp={endDrag} onPointerCancel={endDrag} />
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className={styles.controls}>
            <fieldset disabled={!image || busy}>
              <legend>Crop shape</legend>
              <div className={styles.chips}>
                {SHAPES.map((entry) => (
                  <button key={entry.id} type="button" aria-pressed={entry.id === shapeId}
                    className={entry.id === shapeId ? styles.chipActive : styles.chip} onClick={() => applyShape(entry, frame)}>{entry.label}</button>
                ))}
              </div>
              <p className={styles.muted}>Drag the box to move it, or its corners to resize it.</p>
            </fieldset>

            <fieldset disabled={!image || busy}>
              <legend>Turn and flip</legend>
              <div className={styles.chips}>
                <button type="button" className={styles.chip} onClick={() => turn(false)}>↺ Left</button>
                <button type="button" className={styles.chip} onClick={() => turn(true)}>↻ Right</button>
                <button type="button" className={styles.chip} onClick={() => setEdits((current) => flipEdits(current, 'x'))}>⇋ Mirror</button>
                <button type="button" className={styles.chip} onClick={() => setEdits((current) => flipEdits(current, 'y'))}>⇅ Upside down</button>
              </div>
              <label className={styles.slider}>
                <span>Straighten <output>{edits.angle}°</output></span>
                <input type="range" min={-45} max={45} step={0.5} value={edits.angle}
                  onChange={(event) => { const angle = Number(event.target.value); setEdits((current) => ({ ...current, angle })); }} />
              </label>
            </fieldset>

            <fieldset disabled={!image || busy}>
              <legend>Adjust</legend>
              {SLIDERS.map(([key, label]) => (
                <label key={key} className={styles.slider}>
                  <span>{label} <output>{edits[key]}%</output></span>
                  <input type="range" min={0} max={200} value={edits[key]}
                    onChange={(event) => { const value = Number(event.target.value); setEdits((current) => ({ ...current, [key]: value })); }} />
                </label>
              ))}
            </fieldset>

            <fieldset disabled={!image || busy}>
              <legend>Size and format</legend>
              <div className={styles.row}>
                <label>Width (px)
                  <input type="number" min={1} max={8192} value={outWidth ?? natural.width}
                    onChange={(event) => { const value = Math.round(Number(event.target.value)); setOutWidth(value > 0 ? Math.min(value, 8192) : null); }} />
                </label>
                <label>Save as
                  <select value={type} onChange={(event) => setType(event.target.value as OutputType)}>
                    <option value="image/jpeg">JPEG (photos)</option>
                    <option value="image/png">PNG (transparent)</option>
                    <option value="image/webp">WebP (small)</option>
                  </select>
                </label>
              </div>
              {type !== 'image/png' && (
                <label className={styles.slider}>
                  <span>Quality <output>{quality}%</output></span>
                  <input type="range" min={40} max={100} value={quality} onChange={(event) => setQuality(Number(event.target.value))} />
                </label>
              )}
              <p className={styles.muted} role="status">
                New image: {output.width} × {output.height} px{outWidth !== null && <> · <button type="button" className={styles.link} onClick={() => setOutWidth(null)}>use the crop&apos;s own size</button></>}
                {enlarged && '. Larger than the crop, so it may look soft.'}
              </p>
            </fieldset>
          </div>
        </div>

        <div className={styles.footer}>
          <span className={styles.muted}>Saved as a new image. The original stays as it is.</span>
          <button type="button" className={styles.chip} onClick={reset} disabled={!changed || busy}>Reset</button>
          <button type="button" className={useLabel ? styles.chip : styles.primary} onClick={() => void save(false)} disabled={!image || !changed || busy}>
            {busy ? 'Saving…' : 'Save as new image'}
          </button>
          {useLabel && (
            <button type="button" className={styles.primary} onClick={() => void save(true)} disabled={!image || !changed || busy}>
              {busy ? 'Saving…' : useLabel}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
