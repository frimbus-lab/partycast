// One option of the share picker's audio or quality columns: a card that is a radio
// button, with its title, a hint beneath, and an aside such as the bitrate.

import type { ReactNode } from 'react';

export interface ChoiceCardProps {
  readonly option: { readonly name: string; readonly icon?: ReactNode; readonly title: string };
  readonly hint: string;
  readonly state: {
    readonly checked: boolean;
    readonly disabled: boolean;
    readonly aside?: string;
  };
  readonly pick: () => void;
}

export function ChoiceCard({ option, hint, state, pick }: ChoiceCardProps) {
  return (
    <label className="picker__choice" data-disabled={state.disabled}>
      <input
        type="radio"
        name={option.name}
        className="picker__radio"
        checked={state.checked}
        disabled={state.disabled}
        onChange={pick}
      />
      {option.icon ? <span className="picker__choice-icon">{option.icon}</span> : null}
      <span className="picker__choice-text">
        <span className="picker__choice-title">
          {option.title}
          {state.aside ? <span className="picker__choice-aside">{state.aside}</span> : null}
        </span>
        <span className="picker__choice-hint">{hint}</span>
      </span>
    </label>
  );
}
