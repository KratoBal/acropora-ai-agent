/**
 * HOW LONG AN ANSWER MAY BE (barracuda on #164; acrobot 80248). Nothing bounded it, and the guards behind the model read the whole text: the dose guard's time
 * grows with the square of the length (12 hits, a text made of their words: 16 000 characters 0.8 s, 32 000 characters 3.2 s), and nobody else is answered meanwhile.
 *
 * TWICE WHAT WAS EVER NEEDED: the longest of the 747 stored question-set and measurement answers has 7910 characters, the largest of the 177 measured calls 2706
 * output tokens (2.4 to 2.7 characters each). Tokens alone are no bound for the characters (one can be a long run of the same letter), so there are two numbers.
 * THE PROVIDER COUNTS REASONING IN THE OUTPUT TOKENS: a model that thinks (`chat-model.ts`) has ten thousand more for it, or the thinking could leave no room for the
 * answer. What the customer gets is bounded by the characters either way.
 */
export const MAX_ANSWER_TOKENS = 6_000;
export const MAX_ANSWER_TOKENS_WITH_REASONING = 16_000;
export const MAX_ANSWER_CHARACTERS = 16_000;

export const ANSWER_CUT_NOTE = "A válasz itt félbeszakadt, mert túl hosszú lett. Kérdezz rá arra a részre, amelyik érdekel, és onnan folytatom.";
export const ANSWER_CUT_EMPTY = "Erre most túl hosszú választ írtam volna. Kérdezz egy kicsit szűkebben, és úgy megpróbálom újra.";

/** A line that only announces what comes after it (a heading, a bold title, anything that ends in a colon), or says nothing; and one that ends in a comma, whose sentence goes on in the line that was lost (barracuda on #166). Trimmed first: no pattern here may be slow. */
function announces(line: string): boolean {
  const plain = line.trim();
  return plain.startsWith("#") || /[:,]\**$/.test(plain) || /^[-*_|: ]*$/.test(plain) || /^(?:[-*+•–] |\d{1,2}[.)] )?\*\*[^*]+\*\*$/.test(plain);
}
/** The end of a sentence. A point after a number or a short word ("0.", "kb.", "max.") may stand inside one, so it does not count. */
const SENTENCE_END = /(?<=\p{L}{4}["”)*]{0,3})[.!?](?=\s)/gu;

/**
 * NOTHING HALF-SAID GOES OUT. When the provider stopped the answer (`incomplete`: its reason) or it is over the limit, the last line goes with all that was said in
 * it: "Adagolj 5 ml-t" may have gone on with "hetente" or "ne". A title left without its text goes too. An answer in one line is cut after its last whole sentence.
 * The guards read what this gives back, so they judge what the customer gets.
 */
export function wholeAnswer(text: string, incomplete: string | null): { text: string; cut: string | null } {
  const cut = incomplete ?? (text.length > MAX_ANSWER_CHARACTERS ? "max_characters" : null);
  if (cut === null) return { text, cut };
  const within = text.slice(0, MAX_ANSWER_CHARACTERS);
  const lines = within.split("\n");
  let kept: string;
  if (lines.length > 1) {
    lines.pop();
    while (lines.length > 0 && announces(lines.at(-1)!)) lines.pop();
    kept = lines.join("\n");
  } else {
    const last = [...within.matchAll(SENTENCE_END)].at(-1);
    kept = last ? within.slice(0, last.index + 1) : "";
  }
  return { text: kept.trim() === "" ? ANSWER_CUT_EMPTY : `${kept.trimEnd()}\n\n${ANSWER_CUT_NOTE}`, cut };
}
