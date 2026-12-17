import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { EditorContent, useEditor, useEditorState, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import TextAlign from '@tiptap/extension-text-align';
import ResizableImage from './editor/ResizableImage';
import AssistantPanel from './editor/AssistantPanel';
import { useDraftHistory } from './editor/useDraftHistory';
import { useSiteFonts } from './editor/useSiteFonts';
import { Highlight, KeyboardKey, Subscript, Superscript } from './editor/marks';
import { TableKit } from '@tiptap/extension-table';
import { TextStyleKit } from '@tiptap/extension-text-style';
import { Placeholder } from '@tiptap/extensions';
import MediaManager from './MediaManager';
import CodeEditor from './theme/CodeEditor';
import { formatHtml } from '../lib/formatHtml';
import styles from './ClassicEditor.module.css';

interface ClassicEditorProps {
  value: string;
  onChange: (content: string) => void;
  placeholder?: string;
  /** The content's title. Context for the writing assistant, never inserted; '' is fine. */
  title?: string;
  disabled?: boolean;
  /** Hands the editor to the parent once it exists (e.g. to insert text at the cursor). */
  onEditor?: (editor: Editor | null) => void;
  /**
   * Names the content being edited. When given, undo/redo steps are kept in this browser and survive
   * closing the page. Fixed for the life of the editor: give the component a `key` if it can change.
   */
  draftKey?: string;
}

const swatches = [
  '#000000', '#374151', '#6b7280', '#b91c1c', '#ea580c', '#ca8a04',
  '#15803d', '#0e7490', '#1d4ed8', '#6d28d9', '#be185d', '#ffffff',
];

const highlights = ['#fef08a', '#bbf7d0', '#bfdbfe', '#fecaca', '#e9d5ff', '#fed7aa'];

// Line lengths (in a 24-wide box) that draw each alignment icon.
const alignments: Array<[string, string, Array<[number, number]>]> = [
  ['left', 'Align left', [[3, 21], [3, 15], [3, 21], [3, 15]]],
  ['center', 'Align center', [[3, 21], [6, 18], [3, 21], [6, 18]]],
  ['right', 'Align right', [[3, 21], [9, 21], [3, 21], [9, 21]]],
  ['justify', 'Justify', [[3, 21], [3, 21], [3, 21], [3, 21]]],
];

function Btn({
  onClick, active, title, disabled, children,
}: {
  onClick: () => void;
  active?: boolean;
  title: string;
  disabled?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={active}
      className={active ? styles.toolbarActive : undefined}
      disabled={disabled}
      // Keeps focus in the document so the command applies to the current selection.
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

export default function ClassicEditor({ value, onChange, placeholder, disabled = false, title = '', onEditor, draftKey }: ClassicEditorProps) {
  const [mode, setMode] = useState<'visual' | 'text'>('visual');
  const [mediaOpen, setMediaOpen] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState('https://');
  const [newTab, setNewTab] = useState(false);
  const [colorOpen, setColorOpen] = useState(false);
  const [assistantOpen, setAssistantOpen] = useState(false);

  // TipTap normalises HTML, so editor.getHTML() rarely matches the stored string byte for
  // byte. Comparing against what we last emitted — rather than against the prop — is what
  // stops the editor resetting its document mid-edit and throwing focus to the toolbar.
  const lastEmitted = useRef(value);
  // The Text tab's copy, laid out for reading. Only typing there changes what is saved; just looking does not.
  const [source, setSource] = useState<{ from: string; text: string } | null>(null);
  if (mode === 'text' && source?.from !== value) setSource({ from: value, text: formatHtml(value) });
  const sourceId = useId();
  const draftHistory = useDraftHistory(draftKey, value);
  const fonts = useSiteFonts();
  // The keyboard handlers below are given to TipTap once, so they reach the current undo through a ref.
  const stepRef = useRef<(direction: -1 | 1) => void>(() => {});

  const editor = useEditor({
    // An empty transaction: the toolbar's state is only read after one, and without it the editor stays
    // blank. It changes no content, so nothing is reported as an edit.
    onCreate: ({ editor: instance }) => { instance.view.dispatch(instance.state.tr); },
    editable: !disabled,
    // Create the editor in an effect, not during render. Building it mid-render makes TipTap flush
    // React updates from inside React's own commit, which left an orphaned copy of the whole
    // Presentation section (dead buttons) in the plugin Manage dialog. The empty shell below
    // covers the one frame before the editor exists.
    immediatelyRender: false,
    content: value,
    extensions: [
      StarterKit.configure({
        // target null: without it a link saved for the same tab comes back as "open in new tab" when reloaded.
        link: { openOnClick: false, autolink: true, HTMLAttributes: { rel: 'noreferrer noopener', target: null } },
        heading: { levels: [1, 2, 3, 4, 5, 6] },
        // One history only: with a draftKey the stored steps replace TipTap's.
        ...(draftKey ? { undoRedo: false as const } : {}),
      }),
      ResizableImage.configure({ inline: false, HTMLAttributes: { loading: 'lazy' } }),
      TextAlign.configure({ types: ['heading', 'paragraph'] }),
      TableKit.configure({ table: { resizable: true } }),
      TextStyleKit.configure({ fontSize: false, lineHeight: false }),
      // The tags StarterKit leaves out. <sub>, <sup> and <kbd> are the ones the writing assistant is
      // allowed to answer with — without a mark to receive them, its answer is inserted with that
      // markup silently unwrapped — and <mark> is the author's own highlight. See editor/marks.ts.
      Subscript,
      Superscript,
      KeyboardKey,
      Highlight,
      Placeholder.configure({ placeholder: placeholder || '' }),
    ],
    editorProps: {
      attributes: { class: styles.canvas },
      handleKeyDown: (_view, event) => {
        if (!draftKey || !(event.ctrlKey || event.metaKey) || event.altKey) return false;
        const pressed = event.key.toLowerCase();
        if (pressed !== 'z' && pressed !== 'y') return false;
        event.preventDefault();
        stepRef.current(pressed === 'y' || event.shiftKey ? 1 : -1);
        return true;
      },
      handleDOMEvents: {
        // Undo/redo chosen from the browser's own menus.
        beforeinput: (_view, event) => {
          if (!draftKey || (event.inputType !== 'historyUndo' && event.inputType !== 'historyRedo')) return false;
          event.preventDefault();
          stepRef.current(event.inputType === 'historyRedo' ? 1 : -1);
          return true;
        },
      },
    },
    onUpdate: ({ editor: instance }) => {
      const html = instance.getHTML();
      lastEmitted.current = html;
      onChange(html);
    },
  });

  useEffect(() => {
    if (!editor || mode === 'text') return;
    if (value === lastEmitted.current) return;
    lastEmitted.current = value;
    editor.commands.setContent(value, { emitUpdate: false });
  }, [editor, mode, value]);

  useEffect(() => {
    onEditor?.(editor);
    return () => onEditor?.(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);

  useEffect(() => {
    // No update event: it would report '' back as '<p></p>' and look like an unsaved change.
    editor?.setEditable(!disabled, false);
  }, [disabled, editor]);

  const state = useEditorState({
    editor,
    selector: ({ editor: instance }) => {
      if (!instance) return null;
      return {
        bold: instance.isActive('bold'),
        italic: instance.isActive('italic'),
        underline: instance.isActive('underline'),
        strike: instance.isActive('strike'),
        code: instance.isActive('code'),
        subscript: instance.isActive('subscript'),
        superscript: instance.isActive('superscript'),
        kbd: instance.isActive('kbd'),
        highlight: instance.isActive('highlight'),
        blockquote: instance.isActive('blockquote'),
        codeBlock: instance.isActive('codeBlock'),
        bulletList: instance.isActive('bulletList'),
        orderedList: instance.isActive('orderedList'),
        link: instance.isActive('link'),
        table: instance.isActive('table'),
        image: instance.isActive('image'),
        align: instance.isActive('image')
          ? instance.getAttributes('image').align || 'center'
          : ['left', 'center', 'right', 'justify'].find((a) => instance.isActive({ textAlign: a })) || '',
        heading: [1, 2, 3, 4, 5, 6].find((level) => instance.isActive('heading', { level })) || 'p',
        color: instance.getAttributes('textStyle').color || '',
        fontFamily: instance.getAttributes('textStyle').fontFamily || '',
        // The commands do not exist when the stored history replaces TipTap's.
        canUndo: !draftKey && instance.can().undo(),
        canRedo: !draftKey && instance.can().redo(),
        text: instance.getText(),
      };
    },
  });

  stepRef.current = (direction) => {
    if (!editor || disabled) return;
    const html = draftHistory.step(direction);
    if (html === null) return;
    const { from } = editor.state.selection;
    lastEmitted.current = html;
    editor.commands.setContent(html, { emitUpdate: false });
    editor.chain().focus().setTextSelection(Math.min(from, editor.state.doc.content.size)).run();
    onChange(html);
  };

  if (!editor || !state) return <div className={styles.editor} />;

  const canUndo = draftKey ? draftHistory.canUndo : state.canUndo;
  const canRedo = draftKey ? draftHistory.canRedo : state.canRedo;
  const undo = () => (draftKey ? stepRef.current(-1) : editor.chain().focus().undo().run());
  const redo = () => (draftKey ? stepRef.current(1) : editor.chain().focus().redo().run());

  const locked = disabled || mode === 'text';
  const words = state.text.trim() ? state.text.trim().split(/\s+/).length : 0;

  const applyLink = () => {
    const url = linkUrl.trim();
    setLinkOpen(false);
    if (!url) return;
    editor.chain().focus().extendMarkRange('link').setLink({ href: url, target: newTab ? '_blank' : null }).run();
  };

  return (
    <div className={styles.editor}>
      <div className={styles.header}>
        {/* Two rows, as in WordPress: adding media and the Visual/Text tabs, then the formatting tools. */}
        <div className={styles.topRow}>
          <div className={styles.topActions}>
          {/* First in the editor, with words: adding a picture is what people look for most. */}
          <button type="button" className={styles.addImage} title="Insert image" disabled={locked}
            onMouseDown={(event) => event.preventDefault()} onClick={() => setMediaOpen(true)}>
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <rect x="3" y="3" width="18" height="18" rx="2" />
              <circle cx="8.5" cy="8.5" r="1.5" />
              <path d="m21 15-5-5L5 21" />
            </svg>
            Add image
          </button>
          {/* Beside it, and filled in, so writing help with AI is not something to hunt for. A toggle
              that opens a panel: its pressed state is the panel's open state. */}
          <button type="button" className={styles.aiButton} title="Writing assistant" aria-pressed={assistantOpen} disabled={locked}
            onMouseDown={(event) => event.preventDefault()} onClick={() => setAssistantOpen((open) => !open)}>
            <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
              <path d="M11 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2 2-6zM19 15l.9 2.6 2.6.9-2.6.9L19 22l-.9-2.6-2.6-.9 2.6-.9L19 15z" />
            </svg>
            Write with AI
          </button>
          </div>
        <div className={styles.modes} role="tablist" aria-label="Editor mode">
          <button type="button" role="tab" aria-selected={mode === 'visual'}
            className={mode === 'visual' ? styles.activeMode : ''} onClick={() => setMode('visual')}>Visual</button>
          {/* Switching to the source view closes the assistant. Its answer is not in the textarea, so a
              panel left open across the switch would either lose the answer on the way back or rewrite a
              document the author had since edited by hand in the source. */}
          <button type="button" role="tab" aria-selected={mode === 'text'}
            className={mode === 'text' ? styles.activeMode : ''}
            onClick={() => { if (mode !== 'text') setSource(null); setMode('text'); setAssistantOpen(false); }}>Text</button>
        </div>
        </div>
        <div className={styles.toolbar} role="group" aria-label="Formatting toolbar">
          <select
            aria-label="Text format"
            disabled={locked}
            value={String(state.heading)}
            onChange={(event) => {
              const next = event.target.value;
              if (next === 'p') editor.chain().focus().setParagraph().run();
              else editor.chain().focus().toggleHeading({ level: Number(next) as 1 | 2 | 3 | 4 | 5 | 6 }).run();
            }}
          >
            <option value="p">Paragraph</option>
            {[1, 2, 3, 4, 5, 6].map((level) => <option key={level} value={String(level)}>Heading {level}</option>)}
          </select>

          <select
            aria-label="Font family"
            disabled={locked}
            value={state.fontFamily}
            onChange={(event) => {
              const next = event.target.value;
              if (next) editor.chain().focus().setFontFamily(next).run();
              else editor.chain().focus().unsetFontFamily().run();
            }}
          >
            <option value="">Default font</option>
            {/* A font that arrived by paste or import and is not in the list. */}
            {state.fontFamily && !fonts.some(([, stack]) => stack === state.fontFamily) && <option value={state.fontFamily}>{state.fontFamily}</option>}
            {fonts.map(([name, stack]) => <option key={name} value={stack}>{name}</option>)}
          </select>

          <Btn title="Bold" active={state.bold} disabled={locked} onClick={() => editor.chain().focus().toggleBold().run()}><strong>B</strong></Btn>
          <Btn title="Italic" active={state.italic} disabled={locked} onClick={() => editor.chain().focus().toggleItalic().run()}><em>I</em></Btn>
          <Btn title="Underline" active={state.underline} disabled={locked} onClick={() => editor.chain().focus().toggleUnderline().run()}><u>U</u></Btn>
          <Btn title="Strikethrough" active={state.strike} disabled={locked} onClick={() => editor.chain().focus().toggleStrike().run()}><s>S</s></Btn>
          <Btn title="Inline code" active={state.code} disabled={locked} onClick={() => editor.chain().focus().toggleCode().run()}>{'</>'}</Btn>
          {/* The glyph is the tag: an author pressing these sees the same shape the HTML will take. */}
          <Btn title="Subscript" active={state.subscript} disabled={locked} onClick={() => editor.chain().focus().toggleSubscript().run()}>x<sub>2</sub></Btn>
          <Btn title="Superscript" active={state.superscript} disabled={locked} onClick={() => editor.chain().focus().toggleSuperscript().run()}>x<sup>2</sup></Btn>
          <Btn title="Keyboard key" active={state.kbd} disabled={locked} onClick={() => editor.chain().focus().toggleKbd().run()}>⌨</Btn>
          <Btn title="Highlight" active={state.highlight} disabled={locked} onClick={() => editor.chain().focus().toggleHighlight().run()}><mark>H</mark></Btn>

          <span className={styles.divider} />
          <div className={styles.colorWrap}>
            <Btn title="Text colour" active={colorOpen} disabled={locked} onClick={() => setColorOpen((open) => !open)}>
              <span className={styles.colorGlyph}>A<span className={styles.colorBar} style={{ background: state.color || '#111827' }} /></span>
            </Btn>
            {colorOpen && !locked && (
              <div className={styles.colorPopover}>
                <p>Text colour</p>
                <div className={styles.swatches}>
                  {swatches.map((color) => (
                    <button key={color} type="button" title={color} style={{ background: color }}
                      className={state.color === color ? styles.swatchActive : styles.swatch}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => { editor.chain().focus().setColor(color).run(); setColorOpen(false); }} />
                  ))}
                </div>
                <p>Highlight</p>
                <div className={styles.swatches}>
                  {highlights.map((color) => (
                    <button key={color} type="button" title={color} style={{ background: color }} className={styles.swatch}
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => { editor.chain().focus().setBackgroundColor(color).run(); setColorOpen(false); }} />
                  ))}
                </div>
                <div className={styles.colorActions}>
                  <label>
                    Custom
                    <input type="color" value={state.color || '#111827'}
                      onChange={(event) => editor.chain().focus().setColor(event.target.value).run()} />
                  </label>
                  <button type="button" onMouseDown={(event) => event.preventDefault()}
                    onClick={() => { editor.chain().focus().unsetColor().unsetBackgroundColor().run(); setColorOpen(false); }}>
                    Clear
                  </button>
                </div>
              </div>
            )}
          </div>

          <span className={styles.divider} />
          <Btn title="Blockquote" active={state.blockquote} disabled={locked} onClick={() => editor.chain().focus().toggleBlockquote().run()}>❞</Btn>
          <Btn title="Code block" active={state.codeBlock} disabled={locked} onClick={() => editor.chain().focus().toggleCodeBlock().run()}>▤</Btn>
          <Btn title="Bulleted list" active={state.bulletList} disabled={locked} onClick={() => editor.chain().focus().toggleBulletList().run()}>•≡</Btn>
          <Btn title="Numbered list" active={state.orderedList} disabled={locked} onClick={() => editor.chain().focus().toggleOrderedList().run()}>1≡</Btn>

          <span className={styles.divider} />
          {/* One set for both: a selected picture moves, otherwise the text does. */}
          {alignments.map(([align, label, lines]) => (
            <Btn key={align} title={label} active={state.align === align} disabled={locked || (state.image && align === 'justify')}
              onClick={() => (state.image
                ? editor.chain().focus().updateAttributes('image', { align }).run()
                : editor.chain().focus().setTextAlign(align).run())}>
              <svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                {lines.map(([x1, x2], row) => <line key={row} x1={x1} x2={x2} y1={5 + row * 4.6} y2={5 + row * 4.6} />)}
              </svg>
            </Btn>
          ))}

          <span className={styles.divider} />
          <Btn title="Insert link" active={state.link} disabled={locked}
            onClick={() => { setLinkUrl(editor.getAttributes('link').href || 'https://'); setLinkOpen(true); }}>🔗</Btn>
          <Btn title="Remove link" disabled={locked || !state.link} onClick={() => editor.chain().focus().unsetLink().run()}>⛓</Btn>
          <Btn title="Insert table" disabled={locked}
            onClick={() => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}>⊞</Btn>
          <Btn title="Horizontal rule" disabled={locked} onClick={() => editor.chain().focus().setHorizontalRule().run()}>―</Btn>

          <span className={styles.divider} />
          <Btn title="Undo" disabled={locked || !canUndo} onClick={undo}>↶</Btn>
          <Btn title="Redo" disabled={locked || !canRedo} onClick={redo}>↷</Btn>
          <Btn title="Clear formatting" disabled={locked} onClick={() => editor.chain().focus().unsetAllMarks().clearNodes().run()}>Tx</Btn>

        </div>

      </div>

      {assistantOpen && mode === 'visual' && (
        <AssistantPanel editor={editor} title={title} onClose={() => setAssistantOpen(false)} />
      )}

      {state.table && mode === 'visual' && (
        <div className={styles.tableBar} aria-label="Table controls">
          <button type="button" onClick={() => editor.chain().focus().addColumnBefore().run()}>+ Col before</button>
          <button type="button" onClick={() => editor.chain().focus().addColumnAfter().run()}>+ Col after</button>
          <button type="button" onClick={() => editor.chain().focus().deleteColumn().run()}>Delete col</button>
          <button type="button" onClick={() => editor.chain().focus().addRowBefore().run()}>+ Row before</button>
          <button type="button" onClick={() => editor.chain().focus().addRowAfter().run()}>+ Row after</button>
          <button type="button" onClick={() => editor.chain().focus().mergeOrSplit().run()}>Merge / split</button>
          <button type="button" onClick={() => editor.chain().focus().deleteTable().run()}>Delete table</button>
        </div>
      )}

      {mode === 'visual' ? (
        <EditorContent editor={editor} />
      ) : (
        <fieldset className={styles.source} disabled={disabled}>
          <CodeEditor id={sourceId} label="HTML source" language="html" minRows={16} value={source?.text ?? ''}
            onChange={(next) => { setSource({ from: next, text: next }); onChange(next); }} />
        </fieldset>
      )}

      <div className={styles.footer}>
        <span>{words} {words === 1 ? 'word' : 'words'}, {state.text.length} characters</span>
      </div>

      {mediaOpen && (
        <MediaManager
          heading="Insert image"
          onClose={() => setMediaOpen(false)}
          onSelect={(item) => {
            setMediaOpen(false);
            editor.chain().focus().setImage({ src: item.url, alt: item.alt_text || item.title || '' }).run();
          }}
          onSelectMany={(items) => {
            setMediaOpen(false);
            editor.chain().focus().insertContent(items.map((item) => ({
              type: 'image',
              attrs: { src: item.url, alt: item.alt_text || item.title || '' },
            }))).run();
          }}
        />
      )}

      {linkOpen && (
        <div className={styles.modalBackdrop} role="presentation">
          {/* Not a <form>: the editor sits inside the content form, and a nested form submits that one. */}
          <div className={styles.modal} role="dialog" aria-label="Insert link"
            onKeyDown={(event) => {
              if (event.key === 'Escape') setLinkOpen(false);
              if (event.key === 'Enter' && event.target instanceof HTMLInputElement) { event.preventDefault(); applyLink(); }
            }}>
            <h3>Insert link</h3>
            <label>URL
              <input value={linkUrl} onChange={(event) => setLinkUrl(event.target.value)} autoFocus />
            </label>
            <label className={styles.checkbox}>
              <input type="checkbox" checked={newTab} onChange={(event) => setNewTab(event.target.checked)} /> Open in new tab
            </label>
            <div className={styles.modalActions}>
              <button type="button" onClick={() => setLinkOpen(false)}>Cancel</button>
              <button type="button" onClick={applyLink}>Insert link</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
