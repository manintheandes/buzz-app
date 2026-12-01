/** Action card decks (flkboard, ported from the old board, Josh 2026-11-29).
 *
 * An agent puts one fenced block with the info string `deck` in a message:
 * `{"id", "cards": [{"id", "question", "options": [{"label", "detail", "recommended"}]}]}`,
 * 1 to 5 cards of 2 to 4 options. Submit posts one plain thread reply, one
 * line per answered card (`248a`, `250: his words`) and then the marker line
 * `deck <id> submitted`. Agents' tools parse that exact format, so the rules
 * and strings here must match the old board's. Anything invalid stays an
 * ordinary message. */

export const DECK_LETTERS = "abcd";
const DECK_FENCE = /(^|\n)```deck[ \t]*\n([\s\S]*?)\n```[ \t]*(?=\n|$)/g;
const DECK_ID = /^[A-Za-z0-9_.-]{1,64}$/;
const DECK_CARD_ID = /^[A-Za-z0-9_.-]{1,24}$/;

export type DeckOption = Readonly<{
  label: string;
  detail: string;
  recommended: boolean;
}>;
export type DeckCard = Readonly<{
  id: string;
  question: string;
  options: readonly DeckOption[];
  /** Index of the recommended option, or -1. */
  rec: number;
}>;
export type Deck = Readonly<{ id: string; cards: readonly DeckCard[] }>;
export type ParsedDeck = Readonly<{
  deck: Deck;
  before: string;
  after: string;
}>;
/** A card's pick while answering: an option index, Other, Skip, or nothing. */
export type DeckPick = number | "other" | "skip" | null;
/** A card's recorded answer, read from a reply. */
export type DeckChoice = Readonly<{ pick: number } | { other: string }> | null;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

function text(value: unknown, max: number) {
  return typeof value === "string" && value.trim() && value.length <= max
    ? value.trim()
    : null;
}

/** The deck's normalized form, or null when any rule fails. */
export function validDeck(value: unknown): Deck | null {
  if (!isRecord(value)) return null;
  const id = Number.isInteger(value.id) ? String(value.id) : value.id;
  if (
    typeof id !== "string" ||
    !DECK_ID.test(id) ||
    !Array.isArray(value.cards) ||
    value.cards.length < 1 ||
    value.cards.length > 5
  )
    return null;
  const seen = new Set<string>();
  const cards: DeckCard[] = [];
  for (const card of value.cards as unknown[]) {
    if (!isRecord(card)) return null;
    const cid = Number.isInteger(card.id) ? String(card.id) : card.id;
    if (
      typeof cid !== "string" ||
      !DECK_CARD_ID.test(cid) ||
      seen.has(cid.toLowerCase())
    )
      return null;
    seen.add(cid.toLowerCase());
    const question = text(card.question, 600);
    if (
      !question ||
      !Array.isArray(card.options) ||
      card.options.length < 2 ||
      card.options.length > 4
    )
      return null;
    const options: DeckOption[] = [];
    for (const option of card.options as unknown[]) {
      if (!isRecord(option)) return null;
      const label = text(option.label, 200);
      const detail =
        option.detail == null || option.detail === ""
          ? ""
          : text(option.detail, 600);
      if (
        label === null ||
        detail === null ||
        (option.recommended !== undefined &&
          typeof option.recommended !== "boolean")
      )
        return null;
      options.push({ label, detail, recommended: option.recommended === true });
    }
    cards.push({
      id: cid,
      question,
      options,
      rec: options.findIndex((option) => option.recommended),
    });
  }
  return { id, cards };
}

/** `{deck, before, after}` when the body holds exactly one valid deck block. */
export function parseDeck(body: unknown): ParsedDeck | null {
  if (typeof body !== "string" || !body.includes("```deck")) return null;
  const hits = [...body.matchAll(DECK_FENCE)];
  const hit = hits.length === 1 ? hits[0] : undefined;
  if (!hit) return null;
  let deck: Deck | null;
  try {
    deck = validDeck(JSON.parse(hit[2] ?? ""));
  } catch {
    return null;
  }
  if (!deck) return null;
  const lead = hit[1] ?? "";
  return {
    deck,
    before: body.slice(0, hit.index + lead.length),
    after: body.slice(hit.index + hit[0].length),
  };
}

export const deckMark = (deck: Pick<Deck, "id">) => `deck ${deck.id} submitted`;

/** Whether a reply's body is a submission of this deck. */
export const isDeckReplyBody = (deck: Deck, body: unknown) =>
  String(body ?? "")
    .split("\n")
    .some((line) => line.trim() === deckMark(deck));

/** The picks a deck opens with: each card's recommended option. */
export const initialPicks = (deck: Deck): DeckPick[] =>
  deck.cards.map((card) => (card.rec >= 0 ? card.rec : null));

/** The reply text: one line per answered card, then the marker. */
export function deckReplyBody(
  deck: Deck,
  picks: readonly DeckPick[],
  other: readonly string[],
) {
  const lines: string[] = [];
  deck.cards.forEach((card, i) => {
    const pick = picks[i];
    const words = other[i] ?? "";
    if (typeof pick === "number" && Number.isInteger(pick))
      lines.push(card.id + DECK_LETTERS[pick]);
    else if (pick === "other" && words.trim())
      lines.push(`${card.id}: ${words.replace(/\s+/g, " ").trim()}`);
  });
  lines.push(deckMark(deck));
  return lines.join("\n");
}

/** Each card's answer in one reply body, or null for a card it skipped. */
export function deckChoices(deck: Deck, body: unknown): DeckChoice[] {
  const lines = String(body ?? "")
    .split("\n")
    .map((line) => line.trim());
  return deck.cards.map((card) => {
    for (const line of lines) {
      if (line.startsWith(`${card.id}: `))
        return { other: line.slice(card.id.length + 2) };
      const k =
        line.length === card.id.length + 1 && line.startsWith(card.id)
          ? DECK_LETTERS.indexOf(line.slice(-1))
          : -1;
      if (k >= 0 && k < card.options.length) return { pick: k };
    }
    return null;
  });
}

/** Each card's latest answer across submissions, oldest first: a later
 * submission that answers a card replaces the earlier answer, and one that
 * skips it leaves the earlier answer in place. */
export function latestDeckChoices(
  deck: Deck,
  bodies: readonly string[],
): DeckChoice[] {
  const out: DeckChoice[] = deck.cards.map(() => null);
  for (const body of bodies) {
    if (!isDeckReplyBody(deck, body)) continue;
    deckChoices(deck, body).forEach((choice, i) => {
      if (choice) out[i] = choice;
    });
  }
  return out;
}

/** Picks that reopen a submitted deck on its recorded answers. */
export function picksFromChoices(
  deck: Deck,
  choices: readonly DeckChoice[],
): { picks: DeckPick[]; other: string[] } {
  const picks = initialPicks(deck);
  const other = deck.cards.map(() => "");
  choices.forEach((choice, i) => {
    if (!choice) return;
    if ("pick" in choice) picks[i] = choice.pick;
    else {
      picks[i] = "other";
      other[i] = choice.other;
    }
  });
  return { picks, other };
}
