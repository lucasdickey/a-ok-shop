'use client';

import { useRef, useState } from 'react';
import { track } from '@/app/lib/analytics';

/*
 * The prompt for a person to paste into their own AI assistant, with one button to copy it.
 * Where the browser won't let the page write to the clipboard, the text is selected instead,
 * so the person can copy it with their own keys. Counts each copy (agents_prompt_copied).
 */
export default function CopyPrompt({ prompt }: { prompt: string }) {
  const text = useRef<HTMLParagraphElement>(null);
  const [state, setState] = useState<'idle' | 'copied' | 'selected'>('idle');

  const selectText = () => {
    const node = text.current;
    const selection = window.getSelection();
    if (!node || !selection) return;
    const range = document.createRange();
    range.selectNodeContents(node);
    selection.removeAllRanges();
    selection.addRange(range);
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(prompt);
      setState('copied');
      track('agents_prompt_copied', { method: 'button' });
    } catch {
      selectText();
      setState('selected');
    }
  };

  return (
    <div className="receipt-slip">
      <p
        ref={text}
        id="agent-prompt"
        className="whitespace-pre-wrap font-mono text-sm leading-relaxed"
        onCopy={() => track('agents_prompt_copied', { method: 'keys' })}
      >
        {prompt}
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-4 border-t border-dashed border-dark pt-4">
        <button type="button" onClick={copy} className="btn btn-primary" aria-describedby="agent-prompt">
          {state === 'copied' ? 'Copied' : 'Copy the prompt'}
        </button>
        <p className="text-xs text-dark-light" role="status">
          {state === 'copied' ? 'Paste it into your AI assistant.' : null}
          {state === 'selected' ? 'Selected. Copy it with your keyboard, then paste it into your AI assistant.' : null}
        </p>
      </div>
    </div>
  );
}
