// Form controls in the theme's colours. Each is the native element underneath, so it keeps
// its keyboard behaviour, its label and its role for assistive technology; styles/
// primitives.css draws it.
//
// - Switch: an on/off setting that applies at once (a checkbox with the switch role).
// - Select: one choice of several; its list opens in the theme too (base-select).
// - Slider: a value on a range, its filled part in the accent.

import type { CSSProperties, InputHTMLAttributes, SelectHTMLAttributes } from 'react';

type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'role'>;

export function Switch({ className, ...props }: InputProps) {
  return (
    <input
      {...props}
      type="checkbox"
      role="switch"
      aria-checked={props.checked ?? false}
      className={['switch', className].filter(Boolean).join(' ')}
    />
  );
}

export function Select({ className, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={['select', className].filter(Boolean).join(' ')} />;
}

/** How far along its range `value` is, in percent, for the filled part of the track. */
export function sliderFill(value: number, min: number, max: number): number {
  if (max <= min) {
    return 0;
  }
  return Math.round(((Math.min(Math.max(value, min), max) - min) / (max - min)) * 1000) / 10;
}

export interface SliderProps extends InputProps {
  readonly value: number;
  readonly min: number;
  readonly max: number;
}

export function Slider({ className, style, ...props }: SliderProps) {
  const fill = { '--slider-fill': `${sliderFill(props.value, props.min, props.max)}%` };
  return (
    <input
      {...props}
      type="range"
      className={['slider', className].filter(Boolean).join(' ')}
      style={{ ...style, ...fill } as CSSProperties}
    />
  );
}
