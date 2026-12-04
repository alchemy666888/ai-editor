"use client";

import { useMemo, useState } from "react";
import { buildOutline, type OutlineGroup, type OutlineSymbol } from "@/lib/outline";
import styles from "./outline-panel.module.css";

export default function OutlinePanel({
  fileName,
  source,
  activeLine,
  onJump,
  onHide,
}: {
  fileName: string;
  source: string;
  activeLine?: number;
  onJump: (line: number) => void;
  onHide: () => void;
}) {
  const model = useMemo(() => buildOutline(fileName, source), [fileName, source]);
  return (
    <aside className={styles.panel} aria-label="Outline">
      <div className={styles.heading}>
        <strong>Outline</strong>
        <span className={styles.fileName} title={fileName}>{fileName}</span>
        <button type="button" className={styles.hide} aria-label="Hide outline" onClick={onHide}>×</button>
      </div>
      {model.groups.length > 0 ? (
        <div className={styles.tree}>
          <ul className={styles.list} role="tree" aria-label={`Outline of ${fileName}`}>
            {model.groups.map((group) => (
              <Group key={group.category} group={group} depth={1} activeLine={activeLine} onJump={onJump} />
            ))}
          </ul>
        </div>
      ) : (
        <p className={styles.empty}>
          {model.supported ? "No symbols in this file." : "No outline for this file type."}
        </p>
      )}
      {model.truncated && <p className={styles.note}>Showing the first part of this file.</p>}
    </aside>
  );
}

function Group({
  group,
  depth,
  activeLine,
  onJump,
}: {
  group: OutlineGroup;
  depth: number;
  activeLine?: number;
  onJump: (line: number) => void;
}) {
  const [open, setOpen] = useState(true);
  return (
    <li role="treeitem" aria-expanded={open} aria-level={depth} aria-label={group.category}>
      <div className={styles.row}>
        <button
          type="button"
          className={styles.chevron}
          aria-label={`${open ? "Collapse" : "Expand"} ${group.category}`}
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? "▾" : "▸"}
        </button>
        <span className={styles.category}>{group.category}</span>
      </div>
      {open && (
        <ul className={styles.list} role="group">
          {group.symbols.map((item) => (
            <SymbolRow
              key={`${item.kind}:${item.line}:${item.name}`}
              symbol={item}
              depth={depth + 1}
              activeLine={activeLine}
              onJump={onJump}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

function SymbolRow({
  symbol,
  depth,
  activeLine,
  onJump,
}: {
  symbol: OutlineSymbol;
  depth: number;
  activeLine?: number;
  onJump: (line: number) => void;
}) {
  const nested = symbol.groups.length > 0 || symbol.children.length > 0;
  const [open, setOpen] = useState(true);
  return (
    <li role="treeitem" aria-expanded={nested ? open : undefined} aria-level={depth} aria-label={symbol.name}>
      <div className={styles.row}>
        {nested ? (
          <button
            type="button"
            className={styles.chevron}
            aria-label={`${open ? "Collapse" : "Expand"} ${symbol.name}`}
            aria-expanded={open}
            onClick={() => setOpen((value) => !value)}
          >
            {open ? "▾" : "▸"}
          </button>
        ) : (
          <span className={styles.spacer} aria-hidden="true" />
        )}
        <button
          type="button"
          className={symbol.line === activeLine ? `${styles.name} ${styles.current}` : styles.name}
          aria-current={symbol.line === activeLine ? "true" : undefined}
          onClick={() => onJump(symbol.line)}
        >
          {symbol.name}
        </button>
        <span className={styles.line} aria-hidden="true">{symbol.line}</span>
      </div>
      {nested && open && (
        <>
          {symbol.groups.map((group) => (
            <ul key={group.category} className={styles.list} role="group">
              <Group group={group} depth={depth + 1} activeLine={activeLine} onJump={onJump} />
            </ul>
          ))}
          {symbol.children.length > 0 && (
            <ul className={styles.list} role="group">
              {symbol.children.map((child) => (
                <SymbolRow
                  key={`${child.kind}:${child.line}:${child.name}`}
                  symbol={child}
                  depth={depth + 1}
                  activeLine={activeLine}
                  onJump={onJump}
                />
              ))}
            </ul>
          )}
        </>
      )}
    </li>
  );
}
