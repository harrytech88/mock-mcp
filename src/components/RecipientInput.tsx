'use client';

import { useRef, useState } from 'react';
import { Icon } from './icons';
import type { DirectoryUser } from './UserProvider';

export function RecipientInput({ value, onChange, users, placeholder, allowExternal = true, autoFocus }: {
  value: string[];
  onChange: (next: string[]) => void;
  users: DirectoryUser[];
  placeholder?: string;
  allowExternal?: boolean;
  autoFocus?: boolean;
}) {
  const [text, setText] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  function commit(raw: string) {
    const parts = raw.split(/[,;\s]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);
    if (!parts.length) return;
    const next = [...value];
    for (const p of parts) {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p)) continue;
      if (!next.includes(p)) next.push(p);
    }
    onChange(next);
    setText('');
  }

  return (
    <div className="recipient-input" onClick={() => inputRef.current?.focus()}>
      {value.map((email) => {
        const u = users.find((x) => x.email.toLowerCase() === email);
        return (
          <span key={email} className="recipient-chip" title={email}>
            {u ? u.name : email}
            <button type="button" onClick={(e) => { e.stopPropagation(); onChange(value.filter((v) => v !== email)); }} aria-label={`Remove ${email}`}>
              <Icon name="close" size={11} />
            </button>
          </span>
        );
      })}
      <input
        ref={inputRef}
        value={text}
        autoFocus={autoFocus}
        list="directory-users-datalist"
        placeholder={value.length ? '' : placeholder || 'Add people by email…'}
        onChange={(e) => {
          const v = e.target.value;
          if (/[,;]$/.test(v)) commit(v);
          else setText(v);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === 'Tab') {
            if (text.trim()) {
              e.preventDefault();
              commit(text);
            }
          } else if (e.key === 'Backspace' && !text && value.length) {
            onChange(value.slice(0, -1));
          }
        }}
        onBlur={() => { if (text.trim()) commit(text); }}
      />
      {!allowExternal && null}
      <datalist id="directory-users-datalist">
        {users.map((u) => (
          <option key={u.email} value={u.email}>{u.name} — {u.jobTitle}</option>
        ))}
      </datalist>
    </div>
  );
}
