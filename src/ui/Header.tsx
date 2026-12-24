import type { Ref } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { Back, Close, Refresh } from './icons.tsx';
import type { Own } from './saved.ts';

/** What someone is typing: one end of the trip, or where home or work is. */
export type Field = 'origin' | 'dest' | Own;
export const OWN: Record<Own, string> = { home: '屋企', work: '公司' };
const LABEL: Record<Field, string> = { origin: '起點', dest: '目的地', ...OWN };

interface Props {
  editing: Field | null;
  query: string;
  origin: string;
  /** the street the phone is on */
  street: string | null;
  /** null at home, before there is anywhere to go */
  dest: string | null;
  busy: boolean;
  /** the second field, for others to put the cursor in: phones bring up the keyboard only during a tap */
  destInput: Ref<HTMLInputElement>;
  onEdit: (f: Field) => void;
  onInput: (q: string) => void;
  onCancel: () => void;
  onHome: () => void;
  onRefresh: () => void;
}

/** The green panel of a stop sign: where from and where to. A large question at first, one line once it is answered. */
export function Header({ editing, query, origin, street, dest, busy, destInput, onEdit, onInput, onCancel, onHome, onRefresh }: Props) {
  const answered = dest !== null;
  const field = (f: Field) => ({ editing: editing === f, onFocus: () => onEdit(f), onInput, onCancel });
  const second: Field = editing && editing !== 'origin' ? editing : 'dest';
  return (
    <header class={editing ? 'editing' : answered ? 'answered' : 'asking'}>
      <div class="bar">
        {!editing && !answered && <h1 key="brand" class="brand">邊架車最快</h1>}
        {!editing && answered && <button key="home" type="button" class="round" onClick={onHome} aria-label="返首頁"><Back /></button>}
        <div key="ends" class="ends">
          <FieldBox key="origin" name="origin" label={LABEL.origin} value={editing === 'origin' ? query : origin} note={street} {...field('origin')} />
          <FieldBox key="dest" name="dest" label={LABEL[second]} value={editing && editing !== 'origin' ? query : dest ?? ''} input={destInput} {...field(second)} />
        </div>
        {!editing && answered && <button key="refresh" type="button" class="round refresh" onClick={onRefresh} disabled={busy} aria-label="更新到站時間"><Refresh /></button>}
      </div>
    </header>
  );
}

interface FieldProps { name: string; label: string; value: string; note?: string | null; editing: boolean; input?: Ref<HTMLInputElement>; onFocus: () => void; onInput: (q: string) => void; onCancel: () => void }

/** The box is always there to be tapped, though until then it may look like plain text: phones bring up the keyboard only for a box they were tapped on. */
function FieldBox({ name, label, value, note, editing, input, onFocus, onInput, onCancel }: FieldProps) {
  const own = useRef<HTMLInputElement>(null);
  const box = (input ?? own) as { current: HTMLInputElement | null };
  useEffect(() => { if (!editing) box.current?.blur(); }, [editing]);
  return (
    <div class={`field ${name}${editing ? ' open' : ''}`}>
      <span class="mark" aria-hidden="true" />
      <span class="text" aria-hidden="true">{value}{note && <small>{note}</small>}</span>
      <label>
        <span class={editing ? 'label' : 'visually-hidden'}>{label}</span>
        <input
          ref={box} type="text" enterkeyhint="search" autocomplete="off" value={value} placeholder={editing ? '地方、大廈、街名或車站' : '去邊？'} onFocus={onFocus}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.isComposing) e.currentTarget.blur(); }} onInput={(e) => onInput(e.currentTarget.value)}
        />
      </label>
      {editing && <button type="button" class="clear" onClick={onCancel} aria-label="取消"><Close /></button>}
    </div>
  );
}
