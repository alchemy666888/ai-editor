"use client";

import { useEffect, useId, useRef, useState } from "react";
import { defaultBindings, formatCombo, isDefaultBinding, shortcutCommandLabels, type ShortcutBinding, type ShortcutId } from "@/lib/shortcuts";

const commandOptions = (Object.entries(shortcutCommandLabels) as [ShortcutId, string][])
  .filter(([id]) => id !== "terminalPassthrough")
  .sort((left, right) => left[1].localeCompare(right[1]));
const defaultBindingIds = new Set(defaultBindings.map((binding) => binding.id));

export default function ShortcutManager({
  bindings,
  recordingId,
  notice,
  onCommand,
  onUnbind,
  onAdd,
  onReset,
  onResetAll,
  onStartRecording,
  onCancelRecording,
  onClose,
}: {
  bindings: readonly ShortcutBinding[];
  recordingId: string | null;
  notice: string;
  onCommand: (id: string, command: ShortcutId) => void;
  onUnbind: (id: string) => void;
  onAdd: () => void;
  onReset: (id: string) => void;
  onResetAll: () => void;
  onStartRecording: (id: string) => void;
  onCancelRecording: () => void;
  onClose: () => void;
}) {
  const titleId = useId();
  const filterRef = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const customized = bindings.some((binding) => !isDefaultBinding(binding));
  const needle = query.trim().toLowerCase();
  const visible = bindings.filter((binding) => {
    if (!needle) return true;
    const label = shortcutCommandLabels[binding.command].toLowerCase();
    const shortcut = formatCombo(binding.combo).toLowerCase();
    return label.includes(needle) || shortcut.includes(needle) || binding.command.toLowerCase().includes(needle);
  }).sort((left, right) => {
    const byLabel = shortcutCommandLabels[left.command].localeCompare(shortcutCommandLabels[right.command]);
    if (byLabel) return byLabel;
    return formatCombo(left.combo).localeCompare(formatCombo(right.combo));
  });

  useEffect(() => {
    filterRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!recordingId) return;
    document.querySelector(`[data-shortcut-id="${CSS.escape(recordingId)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [recordingId]);

  return (
    <div className="modal-backdrop" role="presentation">
      <div className="modal shortcuts" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 id={titleId}>Keyboard Shortcuts</h2>
        <p className="shortcut-hint">Change a key or the command it runs. For example, set Ctrl+B to Build. Changes stay in this browser.</p>
        {notice && <p className="shortcut-notice" role="status">{notice}</p>}
        <input ref={filterRef} className="shortcut-filter" aria-label="Filter shortcuts" placeholder="Filter by command or key" value={query} onChange={(event) => setQuery(event.target.value)} />
        <div className="shortcut-list" role="table" aria-label="Shortcut bindings">
          <div className="shortcut-row shortcut-head" role="row">
            <span role="columnheader">Command</span>
            <span role="columnheader">Key</span>
            <span role="columnheader">Actions</span>
          </div>
          {visible.length === 0 && <p className="shortcut-empty">No shortcuts match that filter.</p>}
          {visible.map((binding) => {
            const label = shortcutCommandLabels[binding.command];
            const shortcut = formatCombo(binding.combo);
            const recording = recordingId === binding.id;
            const custom = !defaultBindingIds.has(binding.id);
            return (
              <div className="shortcut-row" role="row" key={binding.id} data-shortcut-id={binding.id}>
                <select aria-label={`Command for ${label} (${shortcut})`} value={binding.command} onChange={(event) => {
                  const value = event.target.value;
                  if (value in shortcutCommandLabels) onCommand(binding.id, value as ShortcutId);
                }}>
                  {commandOptions.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                </select>
                <kbd className={recording ? "shortcut-key recording" : "shortcut-key"}>{recording ? "Press a shortcut…" : shortcut}</kbd>
                <div className="shortcut-actions">
                  {recording
                    ? <button type="button" onClick={onCancelRecording}>Cancel</button>
                    : <button type="button" onClick={() => onStartRecording(binding.id)}>{binding.combo ? "Change" : "Set key"}</button>}
                  <button type="button" onClick={() => onUnbind(binding.id)} disabled={!binding.combo}>Unbind</button>
                  {!isDefaultBinding(binding) && <button type="button" onClick={() => onReset(binding.id)}>{custom ? "Remove" : "Reset"}</button>}
                </div>
              </div>
            );
          })}
        </div>
        <div className="modal-actions">
          <button type="button" onClick={() => { setQuery(""); onAdd(); }}>Add shortcut</button>
          <button type="button" onClick={onResetAll} disabled={!customized}>Reset all</button>
          <button type="button" className="primary" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}
