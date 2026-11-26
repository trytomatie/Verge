// A spoken line with its stage directions set apart (shared/speech.ts): speech in quotes, actions in grey
// italics without the asterisks. Used by the log and the conversation window.
import { speechParts } from '../../shared/speech.ts';

export function Speech({ text }: { text: string }) {
  const parts = speechParts(text);
  return (
    <span className="speech">
      {parts.map((p, i) => (
        <span key={i} className={p.act ? 'speech-act' : 'speech-say'}>
          {i > 0 ? ' ' : ''}
          {p.act ? p.text : `"${p.text}"`}
        </span>
      ))}
    </span>
  );
}
