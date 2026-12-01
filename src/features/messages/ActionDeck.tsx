import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  CaretLeftIcon,
  CaretRightIcon,
} from "../../shared/design-system/icons/index";
import { Button } from "../../shared/design-system/ui/Button";
import { Field } from "../../shared/design-system/ui/Field";
import { IconButton } from "../../shared/design-system/ui/IconButton";
import { Textarea } from "../../shared/design-system/ui/Textarea";
import type { ChannelMessage } from "../relay/contracts";
import type { RelaySession } from "../relay/session";
import type { ThreadSnapshot, ThreadView } from "../relay/threads";
import {
  DECK_LETTERS,
  type Deck,
  type DeckPick,
  deckReplyBody,
  initialPicks,
  isDeckReplyBody,
  latestDeckChoices,
  picksFromChoices,
} from "./action-deck";
import styles from "./ActionDeck.module.css";

const DECK_OK = "✅";
const noSubscribe = () => () => {};
const noSnapshot = () => undefined;

const sentAt = (row: ChannelMessage) => row.createdAtMs ?? row.createdAt * 1000;

/** The deck's thread, read while the deck has replies (or one was just sent). */
function useDeckThread(
  session: RelaySession | undefined,
  message: ChannelMessage,
  enabled: boolean,
) {
  const [view, setView] = useState<ThreadView>();
  const rootId = message.threadRootId ?? message.id;
  useEffect(() => {
    if (!session || !enabled) return;
    let owned: ThreadView;
    try {
      owned = session.thread(message.channelId, rootId);
    } catch {
      return;
    }
    setView(owned);
    void owned.refresh().catch(() => {});
    return () => {
      owned.dispose();
      setView(undefined);
    };
  }, [session, message.channelId, rootId, enabled]);
  return useSyncExternalStore<ThreadSnapshot | undefined>(
    view?.subscribe ?? noSubscribe,
    view ? view.snapshot : noSnapshot,
    view ? view.snapshot : noSnapshot,
  );
}

/** An action card deck inside a message: one card at a time, tap to choose,
 * Submit posts the old board's reply format as a thread reply. */
export function ActionDeck({
  deck,
  message,
  session,
  viewer,
}: {
  deck: Deck;
  message: ChannelMessage;
  session: RelaySession | undefined;
  viewer: string | undefined;
}) {
  const n = deck.cards.length;
  const [sent, setSent] = useState<string>();
  const thread = useDeckThread(
    session,
    message,
    message.replyCount > 0 || !!message.threadRootId || sent !== undefined,
  );
  // Submissions: thread replies holding this deck's marker line, from anyone
  // but the agent that posted the deck, oldest first.
  const submissions = useMemo(
    () =>
      (thread?.replies ?? [])
        .filter(
          (row) =>
            row.id !== message.id &&
            row.authorId !== message.authorId &&
            row.delivery !== "failed" &&
            isDeckReplyBody(deck, row.content),
        )
        .sort((a, b) => sentAt(a) - sentAt(b)),
    [thread?.replies, message.id, message.authorId, deck],
  );
  const bodies = useMemo(() => {
    const list = submissions.map((row) => row.content);
    if (sent !== undefined && !list.some((body) => body.trim() === sent.trim()))
      list.push(sent);
    return list;
  }, [submissions, sent]);
  const submitted = bodies.length > 0;
  const choices = useMemo(
    () => latestDeckChoices(deck, bodies),
    [deck, bodies],
  );

  const canAnswer = !!session && !!viewer && viewer !== message.authorId;
  const [editing, setEditing] = useState(false);
  const [index, setIndex] = useState(0);
  const [picks, setPicks] = useState<DeckPick[]>(() => initialPicks(deck));
  const [other, setOther] = useState<string[]>(() => deck.cards.map(() => ""));
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const otherRef = useRef<HTMLTextAreaElement>(null);
  const focusOther = useRef(false);
  // A new deck body (an edit) starts over.
  const deckKey = JSON.stringify(deck);
  const lastKey = useRef(deckKey);
  useEffect(() => {
    if (lastKey.current === deckKey) return;
    lastKey.current = deckKey;
    setIndex(0);
    setPicks(initialPicks(deck));
    setOther(deck.cards.map(() => ""));
    setError("");
    setEditing(false);
  }, [deckKey, deck]);
  useEffect(() => {
    if (focusOther.current && otherRef.current) {
      focusOther.current = false;
      const box = otherRef.current;
      box.focus();
      box.setSelectionRange(box.value.length, box.value.length);
    }
  });

  if (submitted && !editing) {
    const latest = submissions.at(-1);
    const recorded = latest?.reactions.some(
      (reaction) =>
        reaction.content === DECK_OK &&
        reaction.events.some((event) => event.authorId === message.authorId),
    );
    const recording =
      !recorded &&
      !!latest &&
      (thread?.replies ?? []).some(
        (row) =>
          row.authorId === message.authorId &&
          row.replyParentId === latest.id &&
          /^Recording\b/i.test(row.content.trim()),
      );
    const label = recorded
      ? "Recorded"
      : recording
        ? "Recording"
        : latest
          ? "Waiting on agent"
          : "Submitted";
    return (
      <section className={styles.deck} aria-label={`Action cards ${deck.id}`}>
        <div className={styles.top}>
          <span
            className={styles.receipt}
            data-recorded={recorded || undefined}
            role="status"
          >
            {label}
          </span>
          {canAnswer && (
            <Button
              variant="outline-subtle"
              size="sm"
              onClick={() => {
                const reopened = picksFromChoices(deck, choices);
                setPicks(reopened.picks);
                setOther(reopened.other);
                setIndex(0);
                setError("");
                setEditing(true);
              }}
            >
              Change
            </Button>
          )}
        </div>
        <ul className={styles.done}>
          {deck.cards.map((card, i) => {
            const choice = choices[i];
            return (
              <li key={card.id}>
                <p className={styles.question}>
                  <span className={styles.cardId}>{card.id}</span>
                  {card.question}
                </p>
                {choice ? (
                  <div className={styles.answer}>
                    {"other" in choice
                      ? `Other: ${choice.other}`
                      : `${DECK_LETTERS[choice.pick]}. ${card.options[choice.pick]?.label ?? ""}`}
                  </div>
                ) : (
                  <div className={styles.answer} data-none="">
                    Skipped
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </section>
    );
  }

  const i = Math.max(0, Math.min(index, n - 1));
  const card = deck.cards[i];
  if (!card) return null;
  const last = i === n - 1;
  const go = (to: number) => {
    setIndex(to);
    setError("");
  };
  const choose = (pick: DeckPick) => {
    setPicks((current) => current.map((value, k) => (k === i ? pick : value)));
    setError("");
    focusOther.current = pick === "other";
  };
  const submit = () => {
    if (!session || sending) return;
    const empty = deck.cards.findIndex(
      (_, k) => picks[k] === "other" && !(other[k] ?? "").trim(),
    );
    if (empty >= 0) {
      setIndex(empty);
      setError("Write your answer, or pick another option.");
      focusOther.current = true;
      return;
    }
    const body = deckReplyBody(deck, picks, other);
    setSending(true);
    setError("");
    try {
      session.messages.reply(
        message.channelId,
        message.threadRootId ?? message.id,
        body,
        [],
        [],
        message.id,
      );
      setSent(body);
      setEditing(false);
    } catch (failure) {
      setError(
        `Not sent: ${failure instanceof Error ? failure.message : String(failure)}`,
      );
    } finally {
      setSending(false);
    }
  };
  const option = (
    letter: string,
    label: string,
    detail: string,
    recommended: boolean,
    value: DeckPick,
  ) => (
    // biome-ignore lint/a11y/useSemanticElements: A tappable card with its letter, label, detail and mark, as on the old board; the group is a radiogroup.
    <button
      key={letter}
      type="button"
      role="radio"
      className={styles.option}
      aria-checked={canAnswer && picks[i] === value}
      disabled={!canAnswer || sending}
      onClick={() => choose(value)}
    >
      <span className={styles.letter}>{letter}</span>
      <span className={styles.text}>
        <span className={styles.label}>{label}</span>
        {detail && <span className={styles.detail}>{detail}</span>}
        {recommended && <span className={styles.recommended}>Recommended</span>}
      </span>
    </button>
  );

  return (
    <section className={styles.deck} aria-label={`Action cards ${deck.id}`}>
      <div className={styles.top}>
        <span className={styles.kicker}>
          {canAnswer ? "Your move" : "View only"}
        </span>
        <div className={styles.pager}>
          <IconButton
            aria-label="Previous card"
            icon={<CaretLeftIcon />}
            disabled={i === 0}
            onClick={() => go(i - 1)}
          />
          <span className={styles.count}>{`${i + 1} of ${n}`}</span>
          <IconButton
            aria-label="Next card"
            icon={<CaretRightIcon />}
            disabled={last}
            onClick={() => go(i + 1)}
          />
        </div>
      </div>
      <p className={styles.question}>
        <span className={styles.cardId}>{card.id}</span>
        {card.question}
      </p>
      <div
        className={styles.options}
        role="radiogroup"
        aria-label={card.question}
      >
        {card.options.map((entry, k) =>
          option(
            DECK_LETTERS[k] ?? "",
            entry.label,
            entry.detail,
            entry.recommended,
            k,
          ),
        )}
        {option("…", "Other", "", false, "other")}
      </div>
      {canAnswer && picks[i] === "other" && (
        <div className={styles.other}>
          <Field
            label={`Your answer to card ${card.id}`}
            labelVisibility="hidden"
          >
            <Textarea
              ref={otherRef}
              rows={3}
              maxLength={1000}
              placeholder="In your own words"
              appearance="outlined"
              value={other[i] ?? ""}
              disabled={sending}
              onChange={(event) => {
                const value = event.target.value;
                setOther((current) =>
                  current.map((words, k) => (k === i ? value : words)),
                );
                setError("");
              }}
            />
          </Field>
        </div>
      )}
      {canAnswer && picks[i] === "skip" && (
        <p className={styles.note}>
          Skipped. Tap an option to answer it after all.
        </p>
      )}
      {error && (
        <p className={styles.note} data-error="" role="alert">
          {error}
        </p>
      )}
      {canAnswer && (
        <div className={styles.actions}>
          {editing && (
            <Button
              variant="outline-subtle"
              disabled={sending}
              onClick={() => {
                setEditing(false);
                setError("");
              }}
            >
              Cancel
            </Button>
          )}
          <Button
            variant="outline-subtle"
            disabled={sending}
            onClick={() => {
              choose("skip");
              focusOther.current = false;
              if (!last) go(i + 1);
            }}
          >
            Skip
          </Button>
          <Button
            variant="primary"
            loading={sending}
            onClick={() => (last ? submit() : go(i + 1))}
          >
            {last ? "Submit" : "Next"}
          </Button>
        </div>
      )}
    </section>
  );
}
