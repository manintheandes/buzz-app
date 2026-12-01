import { describe, expect, it } from "vitest";
import {
  deckChoices,
  deckMark,
  deckReplyBody,
  initialPicks,
  isDeckReplyBody,
  latestDeckChoices,
  parseDeck,
  picksFromChoices,
  validDeck,
} from "./action-deck";

const deckJson = {
  id: "plume-2026-11-30-1",
  cards: [
    {
      id: "248",
      question: "Sign the lease renewal?",
      options: [
        { label: "Sign it", recommended: true },
        { label: "Wait a week" },
        { label: "Decline" },
      ],
    },
    {
      id: 249,
      question: "Order more traps?",
      options: [{ label: "Yes", detail: "200 units" }, { label: "No" }],
    },
    {
      id: "250",
      question: "Reply to the landlord?",
      options: [
        { label: "Email" },
        { label: "Call", recommended: true },
        { label: "Text" },
        { label: "Ignore" },
      ],
    },
  ],
};
const body = (json: unknown) =>
  `3 cards. Tap, or say "248a".\n\`\`\`deck\n${JSON.stringify(json)}\n\`\`\`\nThanks.`;

describe("parseDeck", () => {
  it("parses one valid deck and keeps the text around it", () => {
    const parsed = parseDeck(body(deckJson));
    expect(parsed?.deck.id).toBe("plume-2026-11-30-1");
    expect(parsed?.deck.cards.map((card) => card.id)).toEqual([
      "248",
      "249",
      "250",
    ]);
    expect(parsed?.deck.cards.map((card) => card.rec)).toEqual([0, -1, 1]);
    expect(parsed?.deck.cards[1]?.options[0]?.detail).toBe("200 units");
    expect(parsed?.before).toBe('3 cards. Tap, or say "248a".\n');
    expect(parsed?.after).toBe("\nThanks.");
  });

  it("parses a deck that is the whole message", () => {
    const parsed = parseDeck(`\`\`\`deck\n${JSON.stringify(deckJson)}\n\`\`\``);
    expect(parsed?.before).toBe("");
    expect(parsed?.after).toBe("");
  });

  it("leaves invalid JSON, two decks, or no deck as an ordinary message", () => {
    expect(parseDeck("```deck\n{not json}\n```")).toBeNull();
    expect(parseDeck(`${body(deckJson)}\n${body(deckJson)}`)).toBeNull();
    expect(parseDeck("```json\n{}\n```")).toBeNull();
    expect(parseDeck(undefined)).toBeNull();
  });

  it("applies the old board's rules", () => {
    const card = deckJson.cards[0];
    const with_ = (cards: unknown, id: unknown = "d1") =>
      validDeck({ id, cards });
    expect(with_([card])).not.toBeNull();
    expect(with_([])).toBeNull();
    expect(
      with_(Array.from({ length: 6 }, (_, k) => ({ ...card, id: `c${k}` }))),
    ).toBeNull();
    expect(with_([{ ...card, options: [{ label: "only" }] }])).toBeNull();
    expect(
      with_([
        {
          ...card,
          options: Array.from({ length: 5 }, (_, k) => ({ label: `o${k}` })),
        },
      ]),
    ).toBeNull();
    expect(with_([card, { ...card, id: "248" }])).toBeNull();
    expect(with_([{ ...card, id: "bad id" }])).toBeNull();
    expect(with_([{ ...card, question: "  " }])).toBeNull();
    expect(
      with_([
        {
          ...card,
          options: [{ label: "a", recommended: "yes" }, { label: "b" }],
        },
      ]),
    ).toBeNull();
    expect(with_([card], "bad id!")).toBeNull();
    expect(with_([card], 7)?.id).toBe("7");
  });
});

describe("deckReplyBody", () => {
  const deck = parseDeck(body(deckJson))?.deck;
  if (!deck) throw new Error("deck");

  it("writes choices, Other in his words, and the marker line", () => {
    expect(
      deckReplyBody(deck, [0, "other", 2], ["", "  call   her\nfirst ", ""]),
    ).toBe(
      "248a\n249: call her first\n250c\ndeck plume-2026-11-30-1 submitted",
    );
  });

  it("omits skipped, unanswered and empty Other cards", () => {
    expect(deckReplyBody(deck, ["skip", null, "other"], ["", "", " "])).toBe(
      deckMark(deck),
    );
  });

  it("opens on the recommended options", () => {
    expect(initialPicks(deck)).toEqual([0, null, 1]);
    expect(deckReplyBody(deck, initialPicks(deck), ["", "", ""])).toBe(
      "248a\n250b\ndeck plume-2026-11-30-1 submitted",
    );
  });
});

describe("reading answers back", () => {
  const deck = parseDeck(body(deckJson))?.deck;
  if (!deck) throw new Error("deck");

  it("reads each card's answer from a reply", () => {
    const reply =
      "248b\n250: call her first\ndeck plume-2026-11-30-1 submitted";
    expect(isDeckReplyBody(deck, reply)).toBe(true);
    expect(deckChoices(deck, reply)).toEqual([
      { pick: 1 },
      null,
      { other: "call her first" },
    ]);
  });

  it("ignores letters past a card's options and replies without the marker", () => {
    expect(
      deckChoices(deck, "249c\ndeck plume-2026-11-30-1 submitted"),
    ).toEqual([null, null, null]);
    expect(isDeckReplyBody(deck, "248a")).toBe(false);
    expect(latestDeckChoices(deck, ["248a"])).toEqual([null, null, null]);
  });

  it("shows the latest answer when a later reply changes it", () => {
    const mark = deckMark(deck);
    const choices = latestDeckChoices(deck, [
      `248a\n249a\n${mark}`,
      `248c\n${mark}`,
      "248b",
    ]);
    expect(choices).toEqual([{ pick: 2 }, { pick: 0 }, null]);
    expect(picksFromChoices(deck, choices)).toEqual({
      picks: [2, 0, 1],
      other: ["", "", ""],
    });
  });

  it("round-trips a submission", () => {
    const reply = deckReplyBody(deck, [1, "other", 3], ["", "later", ""]);
    const back = picksFromChoices(deck, deckChoices(deck, reply));
    expect(back).toEqual({ picks: [1, "other", 3], other: ["", "later", ""] });
  });
});
