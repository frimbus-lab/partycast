// One option of the share picker's audio or quality columns: a card that is a radio
// button, with its title, a hint beneath, and an aside such as the bitrate.

import type { ReactNode } from 'react';

export interface ChoiceOption {
  /** The radio group's name. */
  readonly name: string;
  readonly title: string;
  readonly hint: string;
  readonly icon?: ReactNode;
  readonly aside?: string;
}

export interface ChoiceState {
  readonly checked: boolean;
  readonly disabled: boolean;
  pick(): void;
}

export function ChoiceCard({ option, state }: { option: ChoiceOption; state: ChoiceState }) {
  return (
    <label className="picker__choice" data-disabled={state.disabled}>
      <input
        type="radio"
        name={option.name}
        className="picker__radio"
        checked={state.checked}
        disabled={state.disabled}
        onChange={state.pick}
      />
      {option.icon ? <span className="picker__choice-icon">{option.icon}</span> : null}
      <span className="picker__choice-text">
        <span className="picker__choice-title">
          {option.title}
          {option.aside ? <span className="picker__choice-aside">{option.aside}</span> : null}
        </span>
        <span className="picker__choice-hint">{option.hint}</span>
      </span>
    </label>
  );
}
