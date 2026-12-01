// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { ChannelMessage } from "../relay/contracts";
import type { RelaySession } from "../relay/session";
import type { ThreadSnapshot } from "../relay/threads";
import { ActionDeck } from "./ActionDeck";
import { parseDeck } from "./action-deck";

afterEach(cleanup);

const AGENT = "a".repeat(64);
const JOSH = "b".repeat(64);
const DECK_ID = "c".repeat(64);
const parsed = parseDeck(
  `\`\`\`deck\n${JSON.stringify({
    id: "plume-1",
    cards: [
      {
        id: "248",
        question: "Sign the lease renewal?",
        options: [
          { label: "Sign it", recommended: true },
          { label: "Wait a week" },
        ],
      },
      {
        id: "250",
        question: "Reply to the landlord?",
        options: [{ label: "Email" }, { label: "Call" }],
      },
    ],
  })}\n\`\`\``,
);
if (!parsed) throw new Error("deck");
const { deck } = parsed;

const row = (over: Partial<ChannelMessage>): ChannelMessage => ({
  id: DECK_ID,
  channelId: "chan",
  authorId: AGENT,
  createdAt: 1,
  content: "",
  mentions: [],
  attachments: [],
  reactions: [],
  replyCount: 0,
  participants: [],
  ...over,
});

function fakeSession(replies: ChannelMessage[] = []) {
  let snapshot: ThreadSnapshot = {
    status: "ready",
    root: undefined,
    replies,
    error: undefined,
    canLoadMore: false,
    limited: false,
  };
  const listeners = new Set<() => void>();
  const reply = vi.fn(() => "outgoing");
  const session = {
    thread: vi.fn(() => ({
      snapshot: () => snapshot,
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      refresh: () => Promise.resolve(),
      loadMore: () => Promise.resolve(),
      retarget: () => Promise.resolve("selected" as const),
      dispose: () => {},
    })),
    messages: { reply },
  } as unknown as RelaySession;
  const push = (next: ChannelMessage[]) => {
    snapshot = { ...snapshot, replies: next };
    for (const listener of listeners) listener();
  };
  return { session, reply, push };
}

it("answers one card at a time and posts the old board's reply in the thread", () => {
  const { session, reply } = fakeSession();
  render(
    <ActionDeck
      deck={deck}
      message={row({})}
      session={session}
      viewer={JOSH}
    />,
  );
  expect(screen.getByText("Sign the lease renewal?")).toBeInTheDocument();
  expect(screen.getByText("Recommended")).toBeInTheDocument();
  expect(screen.getByRole("radio", { name: /Sign it/ })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  fireEvent.click(screen.getByRole("radio", { name: /Wait a week/ }));
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  expect(screen.getByText("2 of 2")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("radio", { name: /Other/ }));
  fireEvent.change(screen.getByRole("textbox"), {
    target: { value: "call  her\nfirst" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Submit" }));
  expect(reply).toHaveBeenCalledWith(
    "chan",
    DECK_ID,
    "248b\n250: call her first\ndeck plume-1 submitted",
    [],
    [],
    DECK_ID,
  );
  expect(screen.getByRole("status")).toHaveTextContent("Submitted");
  expect(screen.getByText("b. Wait a week")).toBeInTheDocument();
  expect(screen.getByText("Other: call her first")).toBeInTheDocument();
});

it("shows the latest recorded answers from the thread, and Recorded on the agent's check", () => {
  const first = row({
    id: "d".repeat(64),
    authorId: JOSH,
    createdAt: 2,
    content: "248a\n250a\ndeck plume-1 submitted",
    threadRootId: DECK_ID,
  });
  const { session, push } = fakeSession([first]);
  render(
    <ActionDeck
      deck={deck}
      message={row({ replyCount: 1 })}
      session={session}
      viewer={JOSH}
    />,
  );
  expect(screen.getByText("a. Sign it")).toBeInTheDocument();
  expect(screen.getByText("a. Email")).toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent("Waiting on agent");
  act(() =>
    push([
      first,
      row({
        id: "e".repeat(64),
        authorId: JOSH,
        createdAt: 3,
        content: "250b\ndeck plume-1 submitted",
        threadRootId: DECK_ID,
        reactions: [
          { content: "✅", events: [{ id: "f".repeat(64), authorId: AGENT }] },
        ],
      }),
    ]),
  );
  expect(screen.getByText("a. Sign it")).toBeInTheDocument();
  expect(screen.getByText("b. Call")).toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent("Recorded");
});

it("is view only for the agent that posted it", () => {
  const { session } = fakeSession();
  render(
    <ActionDeck
      deck={deck}
      message={row({})}
      session={session}
      viewer={AGENT}
    />,
  );
  expect(screen.getByText("View only")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Submit" })).toBeNull();
});
