// The picker's emoji: a compact, curated set that covers how friends react, rather than
// the whole Unicode list (several hundred kilobytes of data and names). Any other emoji
// can be typed or pasted into the picker's field. Each is a fully qualified sequence, so
// every system draws it the same way.

// biome-ignore format: the picker's rows, eight to a line.
export const PICKER_EMOJI = [
  '👍', '👎', '😂', '🤣', '😊', '😍', '🥰', '😎',
  '🤔', '😮', '😢', '😭', '😡', '🤯', '🥳', '😴',
  '🙏', '👏', '🙌', '💪', '👀', '🫡', '🤝', '👋',
  '❤️', '🔥', '✨', '💯', '🎉', '✅', '❌', '⭐',
  '🎮', '🕹️', '🏆', '🎯', '🍿', '🍕', '☕', '🍻',
] as const;

/** Columns of the picker's grid, for moving up and down a row with the arrow keys. */
export const PICKER_COLUMNS = 8;
