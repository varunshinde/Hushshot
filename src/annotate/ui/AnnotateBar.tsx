import type { JSX } from 'preact';
import { COLORS, STAMPS, type Annotation, type RedactMode } from '../model';
import type { AnnTool, Editor, Style } from './state';
import {
  IconArrow,
  IconCallout,
  IconEllipse,
  IconHighlighter,
  IconLine,
  IconPen,
  IconPointer,
  IconRect,
  IconRedact,
  IconRedo,
  IconShield,
  IconSpotlight,
  IconStamp,
  IconStep,
  IconTextTool,
  IconTrash,
  IconUndo,
} from './icons';
import { t as tr } from '../../i18n/t';

const TOOLS: { t: AnnTool; key: string; Icon: (p: { size?: number }) => JSX.Element }[] = [
  { t: 'select', key: 'V', Icon: IconPointer },
  { t: 'arrow', key: 'A', Icon: IconArrow },
  { t: 'line', key: 'L', Icon: IconLine },
  { t: 'rect', key: 'R', Icon: IconRect },
  { t: 'ellipse', key: 'O', Icon: IconEllipse },
  { t: 'pen', key: 'P', Icon: IconPen },
  { t: 'highlighter', key: 'H', Icon: IconHighlighter },
  { t: 'text', key: 'T', Icon: IconTextTool },
  { t: 'step', key: 'N', Icon: IconStep },
  { t: 'callout', key: 'K', Icon: IconCallout },
  { t: 'stamp', key: 'E', Icon: IconStamp },
  { t: 'redact', key: 'B', Icon: IconRedact },
  { t: 'spotlight', key: 'S', Icon: IconSpotlight },
];

const REDACT_MODES: RedactMode[] = ['pixelate', 'blur', 'box'];

/** Which style controls apply to a tool or a selected annotation. */
function controlsFor(kind: string) {
  return {
    color: kind !== 'redact' && kind !== 'spotlight' && kind !== 'stamp',
    width: ['arrow', 'line', 'rect', 'ellipse', 'pen', 'highlighter'].includes(kind),
    size: ['text', 'step', 'callout', 'stamp'].includes(kind),
    opacity: kind !== 'redact' && kind !== 'spotlight',
    fill: kind === 'rect' || kind === 'ellipse' || kind === 'text',
    redact: kind === 'redact',
    stamp: kind === 'stamp',
  };
}

interface Props {
  editor: Editor;
  /** Capture scale (image px per CSS px). */
  scale: number;
  onFindPrivate: () => void;
}

export function AnnotateBar({ editor: ed, scale, onFindPrivate }: Props) {
  const sel = ed.selected ? ed.doc?.items.find((a) => a.id === ed.selected) : undefined;
  const kind = sel?.kind ?? ed.tool;
  const c = controlsFor(kind);
  const st = ed.style;

  /** Change the style for new annotations and, if one is selected, for it too. */
  const setStyle = (patch: Partial<Style>) => {
    ed.setStyle(patch);
    if (!sel) return;
    ed.update(sel.id, (a): Annotation => {
      const n = { ...a } as Annotation & Record<string, unknown>;
      if (patch.color !== undefined && 'color' in n) n.color = patch.color;
      if (patch.opacity !== undefined) n.opacity = a.kind === 'highlighter' ? Math.min(patch.opacity, 0.45) : patch.opacity;
      if (patch.width !== undefined) n.width = Math.max(1, patch.width * scale * (a.kind === 'highlighter' ? 4 : 1));
      if (patch.size !== undefined && 'size' in n) n.size = patch.size * scale * (a.kind === 'step' ? 1.4 : a.kind === 'stamp' ? 2 : 1);
      if (patch.fill !== undefined && a.kind === 'text') n.bg = patch.fill;
      if (patch.fill !== undefined && (a.kind === 'rect' || a.kind === 'ellipse')) n.fill = patch.fill;
      if (patch.redact !== undefined && a.kind === 'redact') n.mode = patch.redact;
      if (patch.stamp !== undefined && a.kind === 'stamp') n.glyph = patch.stamp;
      return n as Annotation;
    });
  };

  return (
    <div class="ann-bar">
      <div class="ann-row">
        <div class="seg ann-tools" role="radiogroup" aria-label={tr('ann.tools')}>
          {TOOLS.map(({ t, key, Icon }) => (
            <button
              key={t}
              role="radio"
              aria-checked={ed.tool === t}
              aria-pressed={ed.tool === t}
              aria-label={tr(`ann.tool.${t}`)}
              title={`${tr(`ann.tool.${t}`)} (${key})`}
              onClick={() => (ed.setTool(t), t !== 'select' && ed.setSelected(null))}
            >
              <Icon size={18} />
            </button>
          ))}
        </div>
        <button class="icon-only flip-rtl" disabled={!ed.canUndo} onClick={ed.undo} aria-label={tr('ann.undo')} title={`${tr('ann.undo')} (⌘Z)`}>
          <IconUndo />
        </button>
        <button class="icon-only flip-rtl" disabled={!ed.canRedo} onClick={ed.redo} aria-label={tr('ann.redo')} title={`${tr('ann.redo')} (⌘⇧Z)`}>
          <IconRedo />
        </button>
        <button onClick={onFindPrivate} title={tr('ann.private.title')}>
          <IconShield /> {tr('ann.private')}
        </button>
      </div>
      <div class="ann-row ann-style" aria-label={tr('ann.style')}>
        {c.color && (
          <div class="swatches" role="radiogroup" aria-label={tr('ann.colour')}>
            {COLORS.map((col) => (
              <button
                key={col}
                role="radio"
                aria-checked={st.color === col}
                aria-label={tr('ann.colourValue', { colour: col })}
                class={`swatch${st.color === col ? ' on' : ''}`}
                style={{ background: col }}
                onClick={() => setStyle({ color: col })}
              />
            ))}
            <input type="color" aria-label={tr('ann.customColour')} value={st.color} onChange={(e) => setStyle({ color: e.currentTarget.value })} />
          </div>
        )}
        {c.width && (
          <label class="inline">
            {tr('ann.width')}
            <input type="range" min={1} max={24} value={st.width} onInput={(e) => ed.setStyle({ width: Number(e.currentTarget.value) })} onChange={(e) => setStyle({ width: Number(e.currentTarget.value) })} />
          </label>
        )}
        {c.size && (
          <label class="inline">
            {tr('ann.size')}
            <input type="range" min={10} max={96} value={st.size} onInput={(e) => ed.setStyle({ size: Number(e.currentTarget.value) })} onChange={(e) => setStyle({ size: Number(e.currentTarget.value) })} />
          </label>
        )}
        {c.opacity && (
          <label class="inline">
            {tr('ann.opacity')}
            <input
              type="range"
              min={10}
              max={100}
              value={Math.round(st.opacity * 100)}
              onInput={(e) => ed.setStyle({ opacity: Number(e.currentTarget.value) / 100 })}
              onChange={(e) => setStyle({ opacity: Number(e.currentTarget.value) / 100 })}
            />
          </label>
        )}
        {c.fill && (
          <label class="inline">
            <input type="checkbox" checked={st.fill} onChange={(e) => setStyle({ fill: e.currentTarget.checked })} />
            {tr(kind === 'text' ? 'ann.background' : 'ann.filled')}
          </label>
        )}
        {c.redact && (
          <div class="seg" role="radiogroup" aria-label={tr('ann.redactStyle')}>
            {REDACT_MODES.map((m) => (
              <button key={m} role="radio" aria-checked={st.redact === m} aria-pressed={st.redact === m} onClick={() => setStyle({ redact: m })}>
                {tr(`ann.redact.${m}`)}
              </button>
            ))}
          </div>
        )}
        {c.stamp && (
          <div class="stamps" role="radiogroup" aria-label={tr('ann.tool.stamp')}>
            {STAMPS.map((g) => (
              <button key={g} role="radio" aria-checked={st.stamp === g} class={st.stamp === g ? 'on' : ''} onClick={() => setStyle({ stamp: g })}>
                {g}
              </button>
            ))}
          </div>
        )}
        {kind === 'redact' && <span class="muted small">{tr('ann.redact.note')}</span>}
        {kind === 'spotlight' && <span class="muted small">{tr('ann.spotlight.note')}</span>}
        {sel && (
          <button onClick={() => ed.remove(sel.id)} aria-label={tr('ann.delete.label')} title={`${tr('ann.delete')} (⌫)`}>
            <IconTrash /> {tr('ann.delete')}
          </button>
        )}
      </div>
    </div>
  );
}
