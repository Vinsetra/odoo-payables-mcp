// Text and numbers on their way to a person or a model.

// What a reader does not see: control and format characters, fillers, variation selectors, the empty Braille cell.
const HIDDEN = String.raw`\p{C}\p{Default_Ignorable_Code_Point}\u{2800}`;
const LINE_BREAKS = String.raw`\p{Zl}\p{Zp}`;
const UNSEEN = new RegExp(`(?![\\t\\r\\n])[${HIDDEN}]`, 'gu');
const NOT_ONE_LINE = new RegExp(`[${HIDDEN}${LINE_BREAKS}]`, 'u');

/** Without the characters that nobody sees, so that a model reads what a person reads. Line breaks and tabs stay. */
export const visible = (s: string): string => s.replace(UNSEEN, '');
/** One line of plain text. */
export const isPlainLine = (s: string): boolean => !NOT_ONE_LINE.test(s);

/** Text from Odoo on one line: a supplier's name cannot draw lines of its own. */
export const oneLine = (s: string, max = 200): string => {
  const flat = visible(s).replace(/\s+/gu, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1).replace(/\p{Cs}$/u, '')}…` : flat; // not half an emoji
};

/** Half away from zero, as on paper. 15 digits first, so that 2.015 x 5 is 10.075 and not 10.074999999999999. */
export const round = (x: number, decimals: number): number =>
  (Math.sign(x) * Math.round(Number((Math.abs(x) * 10 ** decimals).toPrecision(15)))) / 10 ** decimals || 0;

/** A quantity or a price for a sentence: no binary noise, no zeros at the end. */
export const plain = (x: number): string => String(round(x, 6));
