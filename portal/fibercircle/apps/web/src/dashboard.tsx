import {
  ArrowDownLeft,
  ArrowRight,
  BadgeCheck,
  CalendarDays,
  Check,
  ChevronRight,
  CircleDollarSign,
  Clock3,
  Coins,
  History,
  LockKeyhole,
  ShieldCheck,
  UsersRound,
} from "lucide-react";
import type { ReactNode } from "react";
import type { Applicant, Circle, HistoryEvent, InvoiceProgress } from "./api";
import type { Copy, Locale } from "./i18n";
import {
  amountText,
  assetLabel,
  dateText,
  shortAddress,
  totalText,
} from "./model";
import { sampleNames } from "./sample";

export type View = "overview" | "schedule" | "members" | "history";

const eventLabels: Record<string, keyof Copy> = {
  "circle-created": "circleCreated",
  "invite-created": "inviteCreated",
  "join-requested": "joinRequested",
  "join-approved": "joinApproved",
  "join-rejected": "joinRejected",
  "chain-id-attached": "chainAttached",
  "circle-started": "circleStarted",
  "requests-opened": "requestsOpened",
  "draw-commit-prepared": "awaitingCommit",
  "round-requested": "roundRequested",
  "draw-revealed": "drawRevealed",
  "round-approved": "roundApproved",
  "payment-window-opened": "paymentOpened",
  "invoice-reported": "invoiceReported",
  "ready-to-settle": "readyToSettle",
  "commission-due": "commissionDue",
  "commission-invoice-issued": "commissionInvoiceIssued",
  "commission-confirmed": "commissionConfirmed",
  "round-close-indexed": "roundCloseIndexed",
  "payment-reminder": "reminder",
  "payment-window-missed": "paymentMissed",
  "refunds-confirmed": "refundsConfirmed",
  "default-projected": "defaultProjected",
  "member-full-collateral": "fullCollateralAdded",
  "round-retry-ready": "retryReady",
  "partial-settlement": "partialSettlement",
  "retry-blocked": "retryBlocked",
  "round-completed": "roundCompleted",
  "circle-completed": "circleCompleted",
};

const phaseLabels: Record<NonNullable<Circle["round"]>["phase"], keyof Copy> = {
  "awaiting-commit": "awaitingCommit",
  requests: "requests",
  "awaiting-invoices": "awaitingInvoices",
  collecting: "collecting",
  settling: "settling",
  commission: "commissionDue",
  "awaiting-close": "closePending",
  refunding: "refunding",
  challenge: "challenge",
  "needs-review": "needsReview",
};

export function circleName(circle: Circle, sample: boolean, t: Copy) {
  return sample ? t.sampleName : circle.name;
}
export function phaseText(circle: Circle, t: Copy): string {
  return t[circle.round ? phaseLabels[circle.round.phase] : circle.status];
}
export function chainText(circle: Circle, t: Copy): string {
  const labels = {
    pending: t.chainPending,
    matched: t.chainMatched,
    missing: t.chainMissing,
    mismatch: t.chainMismatch,
    unavailable: t.chainUnavailable,
  };
  return labels[circle.chain.status];
}
export function displayName(
  member: Applicant,
  sample: boolean,
  t: Copy,
): string {
  if (sample && member.index !== null)
    return sampleNames[member.index] ?? t.member;
  return member.index === null
    ? shortAddress(member.address)
    : `${t.member} ${member.index + 1}`;
}

function Avatar({
  member,
  sample,
  t,
}: {
  member: Applicant;
  sample: boolean;
  t: Copy;
}) {
  const initials = sample
    ? displayName(member, sample, t)
        .split(" ")
        .slice(-2)
        .map((part) => part[0])
        .join("")
    : String((member.index ?? 0) + 1);
  return (
    <span
      aria-hidden="true"
      className={`avatar avatar-${(member.index ?? 0) % 5}`}
    >
      {initials}
    </span>
  );
}

function PaymentBadge({ item, t }: { item: InvoiceProgress; t: Copy }) {
  const label =
    item.status === "pending" && item.paidReported
      ? t.reported
      : t[item.status];
  const paid = item.status === "held" || item.status === "settled";
  return (
    <span
      className={`payment-badge ${paid ? "positive" : item.status === "pending" ? "waiting" : "neutral"}`}
    >
      {paid ? <Check size={13} /> : <span className="status-dot" />}
      {label}
    </span>
  );
}

type DashboardProps = {
  circle: Circle;
  view: View;
  setView(view: View): void;
  sample: boolean;
  me?: Applicant;
  organise: boolean;
  t: Copy;
  locale: Locale;
  events: HistoryEvent[];
  moreHistory?: () => void;
  invite(): void;
  decide(member: Applicant, approved: boolean, vouched: boolean): void;
  start(): void;
  inspectDraw(): void;
  technical?: ReactNode;
  action: ReactNode;
  busy: boolean;
};

export function Dashboard(props: DashboardProps) {
  const { circle, view, sample, t, locale, me } = props;
  const { round, params } = circle;
  const approved = circle.applicants.filter(
    (member) => member.decision === "approved",
  );
  const receiver = approved.find((member) => member.index === round?.winner);
  const per = BigInt(params.contribution);
  const total =
    per *
    BigInt(round?.winner != null ? round.outstanding.length : params.n - 1);
  if (view === "members") return <Members {...props} />;
  if (view === "history") return <HistoryList {...props} full />;
  if (view === "schedule")
    return (
      <div className="content-grid schedule-grid">
        <section className="card">
          <div className="section-heading">
            <div>
              <h2>{t.schedule}</h2>
              <p>{t.scheduleHint}</p>
            </div>
            <CalendarDays className="quiet-icon" size={21} />
          </div>
          <dl className="key-values">
            <div>
              <dt>{t.today}</dt>
              <dd>
                {circle.status === "closed"
                  ? t.closed
                  : `${t.round} ${circle.roundNumber} ${t.of} ${params.n}`}
              </dd>
            </div>
            {round?.phase === "requests" && (
              <div>
                <dt>{t.requestEnds}</dt>
                <dd>{dateText(round.requestClosesAt, locale)}</dd>
              </div>
            )}
            {round?.deadline && (
              <div>
                <dt>{t.windowEnds}</dt>
                <dd>{dateText(round.deadline, locale)}</dd>
              </div>
            )}
            <div>
              <dt>{t.nextRequests}</dt>
              <dd>{dateText(circle.nextRequestsAt, locale)}</dd>
            </div>
            <div>
              <dt>{t.perMember}</dt>
              <dd>{totalText(per, circle.asset, locale)}</dd>
            </div>
          </dl>
          {round && (
            <button className="button secondary" onClick={props.inspectDraw}>
              <ShieldCheck size={17} />
              {t.drawCheck}
            </button>
          )}
        </section>
        <HistoryList {...props} />
      </div>
    );

  const collected =
    round?.invoices.filter(
      (item) => item.status === "held" || item.status === "settled",
    ).length ?? 0;
  const close = props.events.find((event) => event.type === "circle-completed")
    ?.details as
    | {
        pool?: string;
        bondRelease?: string;
        members?: { memberIndex: number; deposit: string; surplus: string }[];
      }
    | undefined;
  const ownClose = close?.members?.find(
    (member) => member.memberIndex === me?.index,
  );
  return (
    <>
      <section className="hero">
        <div className="hero-content">
          <span className="hero-state">
            <span className="status-dot" />
            {phaseText(circle, t)}
          </span>
          <h2>{circleName(circle, sample, t)}</h2>
          <p>{sample ? t.sampleSubtitle : t.liveSubtitle}</p>
          <div className="hero-meta">
            <CalendarDays size={17} />
            {t.round} {Math.min(circle.roundNumber, params.n)} {t.of} {params.n}
            {round?.attempt && round.attempt > 1 ? (
              <>
                <span className="hero-divider" />
                {t.attempt} {round.attempt}
              </>
            ) : null}
            {round?.deadline ? (
              <>
                <span className="hero-divider" />
                <Clock3 size={16} />
                {dateText(round.deadline, locale)}
              </>
            ) : null}
          </div>
        </div>
      </section>

      <div className="stats">
        <Stat
          icon={<Coins size={20} />}
          label={t.perMember}
          value={amountText(per, circle.asset, locale)}
          unit={assetLabel(circle.asset)}
          color="gold"
        />
        <Stat
          icon={<CircleDollarSign size={21} />}
          label={t.roundTotal}
          value={amountText(total, circle.asset, locale)}
          unit={assetLabel(circle.asset)}
          color="teal"
        />
        <Stat
          icon={<UsersRound size={20} />}
          label={t.circleMembers}
          value={String(approved.length)}
          unit={`/ ${params.n}`}
          color="lavender"
        />
      </div>

      {!sample && circle.status === "forming" && props.organise && (
        <section className="card formation">
          <div>
            <h2>{t.forming}</h2>
            <p>
              {approved.length !== params.n
                ? t.waitingMembers
                : circle.chainId && circle.chain.status !== "matched"
                  ? t.chainMembers
                  : t.startReady}
            </p>
          </div>
          <div className="inline-actions">
            <button
              className="button secondary"
              onClick={props.invite}
              disabled={props.busy}
            >
              {t.invite}
            </button>
            <button
              className="button primary"
              onClick={props.start}
              disabled={
                props.busy ||
                approved.length !== params.n ||
                (!!circle.chainId && circle.chain.status !== "matched")
              }
            >
              {t.start}
              <ArrowRight size={16} />
            </button>
          </div>
        </section>
      )}

      {circle.status === "closed" ? (
        <section className="card completion">
          <div className="section-heading">
            <div>
              <h2>{t.completionHeading}</h2>
              <p>{t.allTurns}</p>
            </div>
            <BadgeCheck className="quiet-icon" size={24} />
          </div>
          <dl className="key-values">
            <div>
              <dt>{t.circleMembers}</dt>
              <dd>{approved.length}</dd>
            </div>
            <div>
              <dt>{t.defaults}</dt>
              <dd>{circle.defaults.length}</dd>
            </div>
            {close?.bondRelease !== undefined && (
              <div>
                <dt>{t.guaranteeReturned}</dt>
                <dd>{totalText(close.bondRelease, circle.asset, locale)}</dd>
              </div>
            )}
            {close?.pool !== undefined && (
              <div>
                <dt>{t.surplusDistributed}</dt>
                <dd>{totalText(close.pool, circle.asset, locale)}</dd>
              </div>
            )}
            {ownClose && (
              <div>
                <dt>{t.yourSurplus}</dt>
                <dd>{totalText(ownClose.surplus, circle.asset, locale)}</dd>
              </div>
            )}
          </dl>
          <button
            className="button secondary"
            onClick={() => props.setView("history")}
          >
            <History size={17} />
            {t.viewHistory}
          </button>
        </section>
      ) : (
        <div className="content-grid">
          <section className="card contributions-card">
            <div className="section-heading">
              <div>
                <h2>{t.contributions}</h2>
                <p>{t.contributionsHint}</p>
              </div>
              {round?.invoices.length ? (
                <span className="count-chip">
                  {collected}/{round.invoices.length} {t.confirmed}
                </span>
              ) : null}
            </div>
            {round?.invoices.length ? (
              <>
                <div
                  className="progress"
                  role="progressbar"
                  aria-label={t.contributions}
                  aria-valuemin={0}
                  aria-valuemax={round.invoices.length}
                  aria-valuenow={collected}
                >
                  <div
                    style={{
                      width: `${(collected * 100) / round.invoices.length}%`,
                    }}
                  />
                </div>
                {receiver && (
                  <div className="receiver-row">
                    <span className="receiver-icon">
                      <ArrowDownLeft size={18} />
                    </span>
                    <div>
                      <span>{t.receiver}</span>
                      <strong>{displayName(receiver, sample, t)}</strong>
                    </div>
                    <button className="text-button" onClick={props.inspectDraw}>
                      {t.drawCheck}
                      <ChevronRight size={15} />
                    </button>
                  </div>
                )}
                <ul className="member-list">
                  {round.invoices
                    .toSorted((a, b) => a.memberIndex - b.memberIndex)
                    .map((item) => {
                      const member = approved.find(
                        (candidate) => candidate.index === item.memberIndex,
                      );
                      if (!member) return null;
                      return (
                        <li className="member-row" key={item.hash}>
                          <Avatar member={member} sample={sample} t={t} />
                          <div className="member-identity">
                            <strong>
                              {displayName(member, sample, t)}
                              {member.index === me?.index && (
                                <small>{t.you}</small>
                              )}
                            </strong>
                            <span>{totalText(per, circle.asset, locale)}</span>
                          </div>
                          <PaymentBadge item={item} t={t} />
                        </li>
                      );
                    })}
                </ul>
              </>
            ) : (
              <div className="empty-inline">
                <UsersRound size={23} />
                <span>{t.noContributions}</span>
              </div>
            )}
            {approved.length > 0 && (
              <button
                className="text-button list-link"
                onClick={() => props.setView("members")}
              >
                {t.members}
                <ArrowRight size={15} />
              </button>
            )}
          </section>
          <div className="side-stack">
            {props.action}
            {me?.position && (
              <section className="card position-card">
                <div className="section-heading">
                  <div>
                    <h2>{t.yourPosition}</h2>
                  </div>
                  <LockKeyhole className="quiet-icon" size={19} />
                </div>
                <dl className="key-values">
                  <div>
                    <dt>{t.yourDeposit}</dt>
                    <dd>
                      {totalText(me.position.deposit, circle.asset, locale)}
                    </dd>
                  </div>
                  <div>
                    <dt>{t.remaining}</dt>
                    <dd>{totalText(me.position.owed, circle.asset, locale)}</dd>
                  </div>
                  <div>
                    <dt>{t.yourTurn}</dt>
                    <dd>
                      {me.position.received ? t.alreadyReceived : t.waitingTurn}
                    </dd>
                  </div>
                </dl>
              </section>
            )}
          </div>
        </div>
      )}
      {props.technical}
    </>
  );
}

function Stat({
  icon,
  label,
  value,
  unit,
  color,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  unit: string;
  color: string;
}) {
  return (
    <div className="stat card">
      <span className={`stat-icon ${color}`}>{icon}</span>
      <div>
        <p>{label}</p>
        <strong>
          {value} <small>{unit}</small>
        </strong>
      </div>
    </div>
  );
}

function Members({
  circle,
  sample,
  t,
  organise,
  invite,
  busy,
  decide,
}: DashboardProps) {
  return (
    <section className="card">
      <div className="section-heading">
        <div>
          <h2>{t.circleMembers}</h2>
          <p>
            {
              circle.applicants.filter(
                (member) => member.decision === "approved",
              ).length
            }{" "}
            {t.of} {circle.params.n}
          </p>
        </div>
        {organise && circle.status === "forming" && (
          <button className="button secondary" onClick={invite} disabled={busy}>
            {t.invite}
          </button>
        )}
      </div>
      {circle.applicants.length === 0 ? (
        <p className="empty-inline">{t.noMembers}</p>
      ) : (
        <ul className="member-list">
          {circle.applicants.map((member) => (
            <li className="member-row member-full" key={member.lockHash}>
              <Avatar member={member} sample={sample} t={t} />
              <div className="member-identity">
                <strong>{displayName(member, sample, t)}</strong>
                <span>
                  {sample && member.lockHash === circle.organiser.lockHash
                    ? t.organiser
                    : !sample
                      ? shortAddress(member.address)
                      : t.member}
                </span>
              </div>
              {member.decision === "pending" && organise ? (
                <form
                  className="member-actions"
                  onSubmit={(event) => {
                    event.preventDefault();
                    decide(
                      member,
                      true,
                      new FormData(event.currentTarget).get("vouch") === "on",
                    );
                  }}
                >
                  <label className="check-label">
                    <input type="checkbox" name="vouch" />
                    {t.vouch}
                  </label>
                  <div>
                    <button
                      className="button secondary compact"
                      type="button"
                      onClick={() => decide(member, false, false)}
                      disabled={busy}
                    >
                      {t.reject}
                    </button>
                    <button
                      className="button primary compact"
                      type="submit"
                      disabled={busy}
                    >
                      {t.approve}
                    </button>
                  </div>
                </form>
              ) : (
                <span
                  className={`payment-badge ${member.decision === "approved" ? "positive" : "neutral"}`}
                >
                  {member.decision === "approved"
                    ? t.joined
                    : member.decision === "pending"
                      ? t.pendingApproval
                      : t.declined}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function HistoryList({
  circle,
  events,
  t,
  locale,
  sample,
  moreHistory,
  setView,
  full,
}: DashboardProps & { full?: boolean }) {
  const rows = events.toReversed().slice(0, full ? events.length : 4);
  return (
    <section className="card">
      <div className="section-heading">
        <div>
          <h2>{sample ? t.sampleHistory : t.history}</h2>
        </div>
        <History className="quiet-icon" size={21} />
      </div>
      {rows.length === 0 ? (
        <p className="empty-inline">{t.noHistory}</p>
      ) : (
        <ol className="history-list">
          {rows.map((event) => {
            const index = event.details.winner ?? event.details.memberIndex;
            const person =
              typeof index === "number"
                ? circle.applicants.find((item) => item.index === index)
                : undefined;
            return (
              <li key={event.id}>
                <span className="history-dot" />
                <div>
                  <strong>{t[eventLabels[event.type] ?? "detailsFor"]}</strong>
                  <p>
                    {[
                      typeof event.details.round === "number"
                        ? `${t.round} ${event.details.round}`
                        : "",
                      person && displayName(person, sample, t),
                      event.type === "payment-window-opened" &&
                        typeof event.details.poolCut === "string" &&
                        `${t.feeToPool} ${totalText(event.details.poolCut, circle.asset, locale)}`,
                      event.type === "payment-window-opened" &&
                        typeof event.details.lpCut === "string" &&
                        `${t.feeToProvider} ${totalText(event.details.lpCut, circle.asset, locale)}`,
                      event.type === "default-projected" &&
                        typeof event.details.depositUsed === "string" &&
                        `${t.defaultFromDeposit} ${totalText(event.details.depositUsed, circle.asset, locale)}`,
                      event.type === "default-projected" &&
                        typeof event.details.bondUsed === "string" &&
                        `${t.defaultFromBond} ${totalText(event.details.bondUsed, circle.asset, locale)}`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
                <time dateTime={new Date(event.at * 1000).toISOString()}>
                  {dateText(event.at, locale)}
                </time>
              </li>
            );
          })}
        </ol>
      )}
      {full ? (
        moreHistory && (
          <button className="button secondary" onClick={moreHistory}>
            {t.viewAll}
          </button>
        )
      ) : (
        <button className="text-button" onClick={() => setView("history")}>
          {t.viewHistory}
          <ArrowRight size={15} />
        </button>
      )}
    </section>
  );
}
